/**
 * Demo mode (no API keys): queue in localStorage, image files in IndexedDB
 * (photos are too big for localStorage). Works between tabs of ONE browser only.
 */
import type { Order } from '../../types';
import { dhakaDay } from '../id';
import type { Backend } from './types';

const ORDERS = 'sajib.demo.orders';
const COUNTER = 'sajib.demo.counter';
const CHANNEL = 'sajib.demo';

let dbPromise: Promise<IDBDatabase> | null = null;
function db() {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open('sajib-demo', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('files');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => { dbPromise = null; reject(req.error); };
  });
  return dbPromise;
}

async function tx<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction('files', mode);
    const req = run(t.objectStore('files'));
    t.oncomplete = () => resolve(req.result);
    t.onerror = t.onabort = () => reject(t.error);
  });
}

const read = (): Order[] => {
  try { return JSON.parse(localStorage.getItem(ORDERS) ?? '[]'); } catch { return []; }
};

function write(orders: Order[]) {
  localStorage.setItem(ORDERS, JSON.stringify(orders));
  if ('BroadcastChannel' in window) {
    const ch = new BroadcastChannel(CHANNEL);
    ch.postMessage('changed');
    ch.close();
  }
}

function nextToken(): number {
  const day = dhakaDay();
  let saved = { day, last: 100 };
  try {
    const v = JSON.parse(localStorage.getItem(COUNTER) ?? 'null');
    if (v?.day === day) saved = v;
  } catch { /* start again */ }
  saved.last += 1;
  localStorage.setItem(COUNTER, JSON.stringify(saved));
  return saved.last;
}

async function remove(order: Order) {
  for (const p of order.pages) await tx('readwrite', (s) => s.delete(p.path));
  write(read().filter((o) => o.id !== order.id));
}

export const demoBackend: Backend = {
  mode: 'demo',
  async submit(order, onProgress) {
    const existing = read().find((o) => o.id === order.id);
    if (existing) return existing.token;
    const pages = [];
    for (let i = 0; i < order.pages.length; i++) {
      const p = order.pages[i];
      const path = `${dhakaDay()}/${order.id}/${i}-${p.role}`;
      await tx('readwrite', (s) => s.put(p.blob, path));
      pages.push({ role: p.role, name: p.name, mime: p.blob.type, path, edit: p.edit });
      onProgress?.(i + 1, order.pages.length);
    }
    const token = nextToken();
    const { pages: _drop, ...meta } = order;
    write([...read(), { ...meta, token, createdAt: new Date().toISOString(), pages }]);
    return token;
  },
  async listOrders() {
    return read().sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  },
  subscribe(onChange) {
    const ch = 'BroadcastChannel' in window ? new BroadcastChannel(CHANNEL) : null;
    if (ch) ch.onmessage = () => onChange();
    const onStorage = (e: StorageEvent) => { if (e.key === ORDERS) onChange(); };
    window.addEventListener('storage', onStorage);
    const timer = window.setInterval(onChange, 5000);
    return () => { ch?.close(); window.removeEventListener('storage', onStorage); window.clearInterval(timer); };
  },
  async getFile(path) {
    const blob = await tx<Blob | undefined>('readonly', (s) => s.get(path));
    if (!blob) throw new Error('File not found');
    return blob;
  },
  async updatePages(orderId, pages) {
    write(read().map((o) => (o.id === orderId ? { ...o, pages } : o)));
  },
  deleteOrder: remove,
  async purgeOlderThan(hours) {
    const limit = Date.now() - hours * 3600_000;
    for (const o of read()) if (Date.parse(o.createdAt) < limit) await remove(o);
  },
  async isSignedIn() { return true; },
  async signIn() {},
  async signOut() {},
};
