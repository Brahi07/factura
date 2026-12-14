// Facture PDF (A4, plusieurs pages si besoin) écrite à la main : aucune bibliothèque, aucun service externe.
// Polices standard Helvetica / Helvetica-Bold (WinAnsi) : toujours présentes dans les lecteurs PDF et les imprimantes.
import { formatNumber, formatDate, formatQty, formatPhone, invoiceNumber } from '../core/format.js';

const W = 595.28; const H = 841.89; const M = 40;
const BLUE = [0.184, 0.357, 0.827]; const INK = [0.12, 0.165, 0.267]; const MUTED = [0.42, 0.46, 0.53]; const LINE = [0.86, 0.89, 0.93];

// Largeurs Helvetica (1/1000 em) pour les caractères 32..126
const REG = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584];
const BOLD = [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584];

/** Texte -> octets WinAnsi (caractères inconnus -> « ? »). */
function toWin(text) {
  let out = '';
  for (const ch of String(text ?? '').normalize('NFC')) {
    const c = ch.codePointAt(0);
    if (c === 0x202f || c === 0x00a0 || c === 0x2009) out += ' ';
    else if (c === 0x2019 || c === 0x2018) out += "'";
    else if (c === 0x201c) out += '\x93'; else if (c === 0x201d) out += '\x94';
    else if (c === 0x2013) out += '\x96'; else if (c === 0x2014) out += '\x97';
    else if (c === 0x153) out += '\x9c'; else if (c === 0x152) out += '\x8c';
    else if (c === 0x20ac) out += '\x80'; else if (c === 0x2022) out += '\x95';
    else if (c === 0xd7) out += '\xd7';
    else if (c < 32) out += ' ';
    else if (c <= 126 || (c >= 160 && c <= 255)) out += String.fromCharCode(c);
    else out += '?';
  }
  return out;
}
function charW(code, bold) {
  if (code >= 32 && code <= 126) return (bold ? BOLD : REG)[code - 32];
  if (code === 0x92) return bold ? 278 : 222;
  if (code === 0x96 || code === 0x95) return 556; if (code === 0x97) return 1000;
  if (code === 0xd7) return 584;
  if (code === 0x9c) return 944;
  if (code >= 192 && code <= 255) { // lettres accentuées : même largeur que la lettre de base
    const base = String.fromCharCode(code).normalize('NFD').charCodeAt(0);
    if (base >= 32 && base <= 126) return (bold ? BOLD : REG)[base - 32];
  }
  return 556;
}
const widthOf = (win, size, bold) => { let w = 0; for (let i = 0; i < win.length; i += 1) w += charW(win.charCodeAt(i), bold); return (w * size) / 1000; };
const esc = (win) => win.replace(/[\\()]/g, '\\$&').replace(/[\x80-\xff]/g, (c) => `\\${c.charCodeAt(0).toString(8)}`);

function wrapText(text, maxW, size, bold) {
  const words = toWin(text).split(/\s+/).filter(Boolean);
  const lines = []; let cur = '';
  const push = () => { if (cur) lines.push(cur); cur = ''; };
  for (let w of words) {
    // mot trop long : on le coupe
    while (widthOf(w, size, bold) > maxW && w.length > 1) {
      let k = w.length - 1; while (k > 1 && widthOf(w.slice(0, k), size, bold) > maxW) k -= 1;
      push(); lines.push(w.slice(0, k)); w = w.slice(k);
    }
    const t = cur ? `${cur} ${w}` : w;
    if (widthOf(t, size, bold) > maxW && cur) { push(); cur = w; } else cur = t;
  }
  push();
  return lines.length ? lines : [''];
}

const f = (n) => (Math.round(n * 100) / 100).toString();
const rgb = (c) => c.map(f).join(' ');
const cfa = (n) => `${formatNumber(n)} F CFA`;

/**
 * @param {object} inv  { seller_name, seller_phone, number, issued_on, client_name, items[{name,qty,unit,unit_price,amount}], subtotal, discount, advance, total, balance, note? }
 * @returns {Uint8Array}
 */
export function invoiceToPdf(inv) {
  const pages = [];
  let ops = []; let y = 0;
  const num = Number(inv.number) > 0 ? invoiceNumber(inv.number) : 'En attente';

  const text = (s, x, yy, { size = 11, bold = false, color = INK, align = 'left' } = {}) => {
    const win = toWin(s); const wd = widthOf(win, size, bold);
    const xx = align === 'right' ? x - wd : align === 'center' ? x - wd / 2 : x;
    ops.push(`BT /${bold ? 'F2' : 'F1'} ${f(size)} Tf ${rgb(color)} rg ${f(xx)} ${f(yy)} Td (${esc(win)}) Tj ET`);
  };
  const line = (x1, y1, x2, y2, color = LINE, w = 0.8) => ops.push(`${rgb(color)} RG ${f(w)} w ${f(x1)} ${f(y1)} m ${f(x2)} ${f(y2)} l S`);
  const rect = (x, yy, w, h, color) => ops.push(`${rgb(color)} rg ${f(x)} ${f(yy)} ${f(w)} ${f(h)} re f`);

  const COL = { qty: 335, pu: 440, total: W - M }; const NAME_W = 235;
  const tableHeader = () => {
    rect(M, y - 6, W - 2 * M, 22, [0.94, 0.96, 0.99]);
    text('DÉSIGNATION', M + 8, y, { size: 8.5, bold: true, color: MUTED });
    text('QUANTITÉ', COL.qty, y, { size: 8.5, bold: true, color: MUTED, align: 'right' });
    text('PRIX UNIT.', COL.pu, y, { size: 8.5, bold: true, color: MUTED, align: 'right' });
    text('MONTANT', COL.total - 8, y, { size: 8.5, bold: true, color: MUTED, align: 'right' });
    y -= 24;
  };
  const newPage = (first) => {
    if (ops.length) pages.push(ops.join('\n'));
    ops = []; y = H - M;
    if (first) {
      text(inv.seller_name || 'Facture', M, y - 14, { size: 20, bold: true });
      if (inv.seller_phone) text(formatPhone(inv.seller_phone), M, y - 32, { size: 10.5, color: MUTED });
      text('FACTURE', W - M, y - 12, { size: 20, bold: true, color: BLUE, align: 'right' });
      text(num, W - M, y - 30, { size: 12, bold: true, align: 'right' });
      text(formatDate(inv.issued_on), W - M, y - 45, { size: 10.5, color: MUTED, align: 'right' });
      line(M, y - 58, W - M, y - 58, BLUE, 1.6);
      text('CLIENT', M, y - 82, { size: 8.5, bold: true, color: MUTED });
      const cl = wrapText(inv.client_name || '', W - 2 * M, 16, true);
      cl.forEach((l, i) => text(l, M, y - 100 - i * 19, { size: 16, bold: true }));
      y = y - 100 - cl.length * 19 - 22;
    } else {
      text(`${inv.seller_name || 'Facture'} — Facture ${num} (suite)`, M, y - 8, { size: 10, color: MUTED });
      y -= 36;
    }
    tableHeader();
  };

  newPage(true);
  for (const it of inv.items || []) {
    const lines = wrapText(it.name, NAME_W, 11, false);
    const rowH = 12 + lines.length * 14;
    if (y - rowH < M + 70) newPage(false);
    const base = y;
    lines.forEach((l, i) => text(l, M + 8, base - i * 14, { size: 11 }));
    text(`${formatQty(it.qty)}${it.unit ? ` ${it.unit}` : ''}`, COL.qty, base, { size: 10.5, align: 'right' });
    text(cfa(it.unit_price), COL.pu, base, { size: 10.5, color: MUTED, align: 'right' });
    text(cfa(it.amount), COL.total - 8, base, { size: 10.5, bold: true, align: 'right' });
    y = base - lines.length * 14 + 2;
    line(M, y - 6, W - M, y - 6);
    y -= 18;
  }

  // Totaux (toujours ensemble, jamais coupés entre deux pages)
  const hasDisc = Number(inv.discount) > 0; const hasAdv = Number(inv.advance) > 0;
  const need = 40 + (hasDisc ? 20 : 0) + 34 + (hasAdv ? 44 : 0) + (inv.note ? 40 : 0) + 40;
  if (y - need < M + 20) newPage(false);
  y -= 8;
  const sum = (label, value, o = {}) => {
    text(label, 355, y, { size: o.size || 11, color: o.labelColor || MUTED, bold: !!o.bold });
    text(value, W - M, y, { size: o.size || 11, bold: !!o.bold, color: o.color || INK, align: 'right' });
    y -= (o.size || 11) + 9;
  };
  sum('Sous-total', cfa(inv.subtotal));
  if (hasDisc) sum('Remise', `-${cfa(inv.discount)}`);
  line(355, y + 10, W - M, y + 10, BLUE, 1.2); y -= 8;
  sum('TOTAL', cfa(inv.total), { size: 15, bold: true, color: BLUE, labelColor: INK });
  if (hasAdv) {
    sum('Avance versée', `-${cfa(inv.advance)}`);
    sum('Reste à payer', cfa(inv.balance), { size: 13, bold: true, labelColor: INK });
  }
  if (inv.note) {
    y -= 10; text('Note', M, y, { size: 8.5, bold: true, color: MUTED }); y -= 14;
    for (const l of wrapText(inv.note, W - 2 * M, 10.5, false).slice(0, 6)) { text(l, M, y, { size: 10.5 }); y -= 13; }
  }
  y -= 18;
  text('Merci pour votre confiance.', M, y, { size: 11 });
  pages.push(ops.join('\n'));

  // Pied de page + numéros
  const total = pages.length;
  const content = pages.map((p, i) => `${p}\nBT /F1 8.5 Tf ${rgb(MUTED)} rg ${f(M)} 24 Td (${esc(toWin(`Facture ${num} · ${inv.seller_name || ''}`))}) Tj ET\nBT /F1 8.5 Tf ${rgb(MUTED)} rg ${f(W - M - widthOf(`Page ${i + 1} / ${total}`, 8.5, false))} 24 Td (Page ${i + 1} / ${total}) Tj ET`);

  // Assemblage du fichier
  const objs = []; // index = numéro d'objet - 1
  objs[0] = '<< /Type /Catalog /Pages 2 0 R >>';
  const firstPage = 5;
  objs[1] = `<< /Type /Pages /Kids [${content.map((_, i) => `${firstPage + i * 2} 0 R`).join(' ')}] /Count ${total} >>`;
  objs[2] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
  objs[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>';
  content.forEach((c, i) => {
    const pn = firstPage + i * 2;
    objs[pn - 1] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${f(W)} ${f(H)}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${pn + 1} 0 R >>`;
    objs[pn] = `<< /Length ${c.length} >>\nstream\n${c}\nendstream`;
  });
  let out = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';
  const offsets = [];
  objs.forEach((o, i) => { offsets.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Info << /Title (${esc(toWin(`Facture ${num}`))}) /Producer (Factura) >> >>\nstartxref\n${xref}\n%%EOF\n`;
  const bytes = new Uint8Array(out.length);
  for (let i = 0; i < out.length; i += 1) bytes[i] = out.charCodeAt(i) & 0xff;
  return bytes;
}

export const invoiceToPdfBlob = (inv) => new Blob([invoiceToPdf(inv)], { type: 'application/pdf' });
