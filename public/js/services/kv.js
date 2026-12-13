// Petit stockage clé-valeur persistant (IndexedDB), avec repli en mémoire.
// Sert au cache de lecture hors-ligne et à la file d'attente d'envoi. Vidé à la déconnexion.

const DB = 'factura';
const STORE = 'kv';
let dbp;
const mem = new Map();

function open() {
  if (!dbp) {
    dbp = new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') { reject(new Error('no-idb')); return; }
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    }).catch(() => null);
  }
  return dbp;
}

function tx(db, mode, fn) {
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const store = t.objectStore(STORE);
    const out = fn(store);
    t.oncomplete = () => resolve(out && 'result' in out ? out.result : undefined);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

export async function get(key) {
  const db = await open();
  if (!db) return mem.get(key);
  return tx(db, 'readonly', (s) => s.get(key));
}

export async function set(key, value) {
  const db = await open();
  if (!db) { mem.set(key, value); return; }
  await tx(db, 'readwrite', (s) => s.put(value, key));
}

export async function del(key) {
  const db = await open();
  if (!db) { mem.delete(key); return; }
  await tx(db, 'readwrite', (s) => s.delete(key));
}

export async function entries(prefix) {
  const db = await open();
  if (!db) return [...mem.entries()].filter(([k]) => k.startsWith(prefix));
  return new Promise((resolve, reject) => {
    const out = [];
    const t = db.transaction(STORE, 'readonly');
    const req = t.objectStore(STORE).openCursor(IDBKeyRange.bound(prefix, `${prefix}￿`));
    req.onsuccess = () => {
      const c = req.result;
      if (c) { out.push([c.key, c.value]); c.continue(); } else resolve(out);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function clearAll() {
  mem.clear();
  const db = await open();
  if (db) await tx(db, 'readwrite', (s) => s.clear());
}
