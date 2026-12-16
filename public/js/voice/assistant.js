// Assistant vocal de confirmation : présente la facture, pose UNE question (« C'est bon ? »), écoute la réponse,
// applique la correction demandée, met les montants à jour et redemande, jusqu'à ce que l'utilisateur confirme.
// Aucune dépendance au navigateur : la voix (say) et l'écoute (listen) sont injectées -> testable.
import frLang from './lang/fr.js';
import { interpretCommand } from './commands.js';
import { findItemByMention } from './product-match.js';
import { applyCommand } from './draft-ops.js';
import { numberWordsToDigits, normalizeDigits } from './parse-dictation.js';

const fr = frLang.confirm;

const numberIn = (heard) => {
  const t = numberWordsToDigits(normalizeDigits(String(heard))).replace(/\s+/g, '');
  const m = t.match(/\d+(?:[.,]\d+)?/);
  return m ? Number(m[0].replace(',', '.')) : null;
};

/** Réponse à une question précise (« Quel est le prix du ciment ? » -> « six mille »). */
export function answerForNeed(needs, index, heard) {
  const text = String(heard || '').trim().replace(/[.!?]+$/, '');
  if (!text) return null;
  if (needs === 'client') return { type: 'set_client', name: text.replace(/^(?:c['’]est\s+|le client\s+(?:c['’]est\s+)?)/i, '') };
  if (needs === 'price') { const n = numberIn(text); return n && Number.isInteger(n) ? { type: 'set_price', index, price: n } : null; }
  if (needs === 'qty') { const n = numberIn(text); return n && n > 0 ? { type: 'set_qty', index, qty: n } : null; }
  return null;
}

export class VoiceAssistant {
  /**
   * @param {object} o
   * @param {() => object} o.getDraft
   * @param {(draft:object, change:object) => void} o.onChange  appelé après chaque correction (met l'écran à jour)
   * @param {(line:{show:string}, who:'assistant'|'user') => void} [o.onLine]  journal affiché à l'écran
   * @param {(text:string) => Promise<any>} o.say
   * @param {() => Promise<{text?:string,error?:string}> & {cancel?:Function}} o.listen
   * @param {(state:string) => void} [o.onState]  speaking | listening | idle
   * @param {() => Array} [o.getProducts]
   */
  constructor(o) { Object.assign(this, { onLine: () => {}, onState: () => {}, getProducts: () => [] }, o); this.stopped = false; this.current = null; this.pending = null; }

  /** Interprète une réponse ; gère la question « Quel produit ? » posée juste avant (commande en attente). */
  _interpret(text, draft) {
    if (this.pending) {
      const idx = findItemByMention(String(text), draft.items);
      if (idx >= 0) {
        const p = this.pending; this.pending = null;
        return p.type === 'set_price' ? { type: 'set_price', index: idx, price: p.price } : { type: 'set_qty', index: idx, qty: p.qty };
      }
      if (/^(?:non|laisse|annule|tant pis|rien)/i.test(String(text).trim())) { this.pending = null; return { type: 'cancel' }; }
    }
    const cmd = interpretCommand(text, draft, { products: this.getProducts() });
    if (cmd.type === 'ambiguous' && cmd.reason === 'which_item' && cmd.price != null) this.pending = { type: 'set_price', price: cmd.price };
    else if (cmd.type !== 'ambiguous') this.pending = null;
    return cmd;
  }

  /**
   * Mode « Corriger ma facture » : pas de présentation complète. On demande ce qu'il faut changer, on applique la
   * correction demandée (sans refaire la facture), on annonce la nouvelle ligne et le total, puis « Autre chose ? ».
   * @returns {'done'|'stopped'|'no_voice'}
   */
  async correct() {
    this.stopped = false; this.pending = null;
    let toSay = [fr.correctStart];
    let silences = 0; let unknowns = 0;
    while (!this.stopped) {
      await this._speak(toSay);
      if (this.stopped) return 'stopped';
      this.onState('listening');
      this.current = this.listen();
      const res = await this.current; this.current = null;
      if (this.stopped) return 'stopped';
      if (res.error === 'unsupported' || res.error === 'not-allowed' || res.error === 'service-not-allowed') { this.onState('idle'); return 'no_voice'; }
      if (!res.text) {
        silences += 1;
        if (silences >= 2) { this.onLine(fr.silence, 'assistant'); this.onState('idle'); return 'stopped'; }
        toSay = [fr.correctStart]; continue;
      }
      silences = 0;
      this.onLine({ show: `« ${res.text} »` }, 'user');
      const draft = this.getDraft();
      const cmd = this._interpret(res.text, draft);
      if (['confirm', 'deny', 'cancel'].includes(cmd.type)) { this.onState('idle'); await this._speak([fr.correctDone]); return 'done'; }
      if (cmd.type === 'repeat') { const sc = fr.confirmScript(draft); toSay = [...sc.lines, fr.correctMore]; continue; }
      if (cmd.type === 'ambiguous') {
        toSay = [cmd.reason === 'remove_all' ? { show: 'Je ne supprime pas tout. Quel produit ?', say: 'Je ne supprime pas tout. Quel produit ?' } : cmd.reason === 'no_such_item' ? { show: 'Je ne trouve pas ce produit dans la facture.', say: 'Je ne trouve pas ce produit dans la facture.' } : fr.whichItem];
        continue;
      }
      const applied = applyCommand(draft, cmd);
      if (!applied.change) {
        unknowns += 1; toSay = [fr.unknownReply];
        if (unknowns >= 3) { this.onState('idle'); return 'stopped'; }
        continue;
      }
      unknowns = 0;
      this.onChange(applied.draft, applied.change);
      const after = fr.afterChangeScript(applied.draft, applied.change);
      toSay = [...after.lines, after.needs !== 'confirm' && applied.change.kind !== 'blank' ? after.ask : fr.correctMore];
      if (applied.change.kind === 'blank') { this.onState('idle'); await this._speak(after.lines); return 'done'; }
    }
    return 'stopped';
  }

  stop() { this.stopped = true; this.current?.cancel?.(); this.onState('idle'); }

  async _speak(lines) {
    for (const l of lines) {
      if (this.stopped) return;
      this.onLine(l, 'assistant');
      this.onState('speaking');
      await this.say(l.say);
    }
  }

  /** @returns {'confirmed'|'cancelled'|'stopped'|'no_voice'} */
  async run() {
    this.stopped = false;
    let script = fr.confirmScript(this.getDraft());
    let toSay = [...script.lines, script.ask];
    let silences = 0; let unknowns = 0;
    while (!this.stopped) {
      await this._speak(toSay);
      if (this.stopped) return 'stopped';
      this.onState('listening');
      this.current = this.listen();
      const res = await this.current;
      this.current = null;
      if (this.stopped) return 'stopped';
      if (res.error === 'unsupported' || res.error === 'not-allowed' || res.error === 'service-not-allowed') { this.onState('idle'); return 'no_voice'; }
      if (!res.text) {
        silences += 1;
        if (silences >= 2) { this.onLine(fr.silence, 'assistant'); this.onState('idle'); return 'stopped'; }
        toSay = [script.ask];
        continue;
      }
      silences = 0;
      this.onLine({ show: `« ${res.text} »` }, 'user');
      const draft = this.getDraft();
      let cmd = script.needs !== 'confirm' && script.needs !== 'items' && script.needs !== 'name' ? answerForNeed(script.needs, script.index, res.text) : null;
      if (script.needs === 'name' && !/^(?:oui|non|c.?est bon)/i.test(res.text.trim())) cmd = { type: 'rename', index: script.index, name: res.text.trim().replace(/[.!?]+$/, '') };
      if (!cmd) cmd = this._interpret(res.text, draft);

      if (cmd.type === 'confirm') {
        if (script.needs === 'confirm') return 'confirmed';
        toSay = [script.ask]; continue; // il manque encore une information
      }
      if (cmd.type === 'cancel') return 'cancelled';
      if (cmd.type === 'repeat') { script = fr.confirmScript(draft); toSay = [...script.lines, script.ask]; continue; }
      if (cmd.type === 'deny') { toSay = [fr.deny]; script = fr.confirmScript(draft); continue; }
      if (cmd.type === 'ambiguous') {
        toSay = [cmd.reason === 'remove_all' ? { show: 'Je ne supprime pas tout. Quel produit ?', say: 'Je ne supprime pas tout. Quel produit ?' } : cmd.reason === 'no_such_item' ? { show: 'Je ne trouve pas ce produit dans la facture.', say: 'Je ne trouve pas ce produit dans la facture.' } : fr.whichItem];
        continue;
      }
      let applied;
      if (cmd.type === 'rename') {
        const next = { ...draft, items: draft.items.map((i, k) => (k === cmd.index ? { ...i, name: cmd.name } : i)) };
        applied = { draft: next, change: { kind: 'name', item: next.items[cmd.index] } };
      } else applied = applyCommand(draft, cmd);
      if (!applied.change) {
        unknowns += 1;
        toSay = [fr.unknownReply];
        if (unknowns >= 3) { this.onState('idle'); return 'stopped'; }
        continue;
      }
      unknowns = 0;
      this.onChange(applied.draft, applied.change);
      script = fr.confirmScript(applied.draft);
      const after = fr.afterChangeScript(applied.draft, applied.change);
      toSay = [...after.lines, after.ask];
    }
    return 'stopped';
  }
}
