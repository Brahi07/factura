// Suivi des chargements réseau : le voyant « connexion lente » n'apparaît que si l'attente dépasse un délai
// (pas de clignotement sur une connexion rapide) et disparaît dès que plus rien n'est en attente.
export function createBusyTracker(delayMs = 1000) {
  let n = 0; let timer = null; let visible = false;
  const subs = new Set();
  const emit = () => subs.forEach((fn) => { try { fn(visible); } catch { /* ignore */ } });
  return {
    begin() {
      n += 1;
      if (n === 1 && !visible) timer = setTimeout(() => { timer = null; if (n > 0) { visible = true; emit(); } }, delayMs);
    },
    end() {
      n = Math.max(0, n - 1);
      if (n === 0) { if (timer) { clearTimeout(timer); timer = null; } if (visible) { visible = false; emit(); } }
    },
    subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },
    get visible() { return visible; },
    get pending() { return n; },
  };
}
export const netBusy = createBusyTracker(1000);
