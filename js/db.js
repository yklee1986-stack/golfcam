// IndexedDB: 라운드 / 영상 / 설정 / 코스 수정값 — 전부 폰 안에만 저장
const DB_NAME = 'golfcam';
let dbp;

function open() {
  if (dbp) return dbp;
  dbp = new Promise((res, rej) => {
    const r = indexedDB.open(DB_NAME, 1);
    r.onupgradeneeded = () => {
      const db = r.result;
      db.createObjectStore('rounds', { keyPath: 'id' });
      const c = db.createObjectStore('clips', { keyPath: 'id' });
      c.createIndex('round', 'roundId');
      db.createObjectStore('kv');
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}

async function tx(store, mode, fn) {
  const db = await open();
  return new Promise((res, rej) => {
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    const out = fn(s);
    t.oncomplete = () => res(out && 'result' in out ? out.result : out);
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error);
  });
}

export const db = {
  put: (store, val, key) => tx(store, 'readwrite', (s) => s.put(val, key)),
  get: (store, key) => tx(store, 'readonly', (s) => s.get(key)),
  del: (store, key) => tx(store, 'readwrite', (s) => s.delete(key)),
  all: (store) => tx(store, 'readonly', (s) => s.getAll()),
  clipsOf: (roundId) => tx('clips', 'readonly', (s) => s.index('round').getAll(roundId)),
  async clipMeta(roundId) {
    const list = await this.clipsOf(roundId);
    return list.map(({ blob, ...m }) => ({ ...m, size: blob?.size || 0 }));
  },
};

export async function requestPersist() {
  try {
    if (navigator.storage?.persist) return await navigator.storage.persist();
  } catch {}
  return false;
}
