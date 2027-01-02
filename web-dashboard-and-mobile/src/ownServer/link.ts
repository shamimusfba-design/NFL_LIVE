/**
 * The one connection of this page to the company's own server (server/src/server.mjs says how the two talk).
 * Entries wait on the device until the server has said that they are saved, also when the page is closed in between.
 */
export class ServerError extends Error {
  name = 'FirebaseError';
  constructor(public code: string, message?: string) { super(message || code); }
}

export type Data = Record<string, any>;
export interface Row { id: string; data: Data; rev: number }
export type Question = { col: string; id: string } | { col: string; where: Array<[string, string, unknown]>; orderBy: Array<[string, 'asc' | 'desc']>; limit: number | null };
export type Write = { op: 'set'; col: string; id: string; data: Data; merge: boolean } | { op: 'delete'; col: string; id: string };
export interface Ear {
  question: Question;
  full: (rows: Row[]) => void;
  change: (up: Row[], gone: string[]) => void;
  lost: () => void;
  refused: (e: ServerError) => void;
}
interface Waiting { id: string; uid: string; at: number; writes: Write[] }

const env = (import.meta as any).env || {};
/** Normally the server the page itself came from. */
export const serverAddress = (): string => (globalThis as any).NFL_SERVER || env.VITE_OWN_SERVER || globalThis.location.origin;

/** How long a question waits for a connection. Entries wait as long as it takes. */
const PATIENCE = 12_000;
const PING_EVERY = 15_000;
const PONG_WITHIN = 8_000;

// ---- what stays on the device ----

let opening: Promise<IDBDatabase | null> | null = null;
function deviceDb(): Promise<IDBDatabase | null> {
  opening ||= new Promise(resolve => {
    try {
      const req = indexedDB.open('nfl-own-server', 1);
      req.onupgradeneeded = () => { req.result.createObjectStore('waiting', { keyPath: 'id' }); req.result.createObjectStore('docs'); };
      req.onsuccess = () => resolve(req.result);
      req.onerror = req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return opening;
}
async function onDevice<T>(store: 'waiting' | 'docs', mode: IDBTransactionMode, act: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
  const db = await deviceDb();
  if (!db) return undefined;
  return new Promise(resolve => {
    try {
      const t = db.transaction(store, mode), req = act(t.objectStore(store));
      t.oncomplete = () => resolve(req.result);
      t.onerror = t.onabort = () => resolve(undefined);
    } catch {
      resolve(undefined);
    }
  });
}
/** The last known state of single records (the own account, the line list, the operators' names), for when the server does not answer. */
export const keepDoc = (path: string, data: Data | null) => void onDevice('docs', 'readwrite', s => s.put(data, path));
export const keptDoc = (path: string) => onDevice<Data | null>('docs', 'readonly', s => s.get(path));

/**
 * The server's database was filled anew (the trial's data gave way to the real ones). What this device kept of the old one must go,
 * or its figures would stay on the screen beside the new ones.
 */
async function startAfresh(epoch: string): Promise<void> {
  const KEY = 'nfl_own_epoch';
  let before: string | null;
  try { before = localStorage.getItem(KEY); localStorage.setItem(KEY, epoch); } catch { return; }
  if (!before || before === epoch) return;
  await onDevice('docs', 'readwrite', s => s.clear());
  await new Promise<void>(resolve => {
    const req = indexedDB.deleteDatabase('nfl-live-shelves');
    req.onsuccess = req.onerror = req.onblocked = () => resolve();
  });
  globalThis.location?.reload();
}

let count = 0;
const newId = () => `${Date.now().toString(36)}-${(count++).toString(36)}-${Math.random().toString(36).slice(2, 12)}${Math.random().toString(36).slice(2, 12)}`;

export class Link {
  private ws: WebSocket | null = null;
  private ready = false;
  private token: string | null = null;
  private greeting = 0;
  private uid: string | null = null;
  private started = false;
  private tries = 0;
  private next = 1;
  private again: ReturnType<typeof setTimeout> | undefined;
  private beat: ReturnType<typeof setInterval> | undefined;
  private pong: ReturnType<typeof setTimeout> | undefined;
  private asked = new Map<number, { message: Data; done: (ok: any) => void; fail: (e: ServerError) => void; timer?: ReturnType<typeof setTimeout>; entry?: boolean }>();
  private ears = new Map<number, Ear>();
  private queue: Waiting[] = [];
  private promises = new Map<string, { done: () => void; fail: (e: ServerError) => void }>();
  private underWay = new Set<string>();
  private loaded: Promise<void> | null = null;
  /** The server does not know this sign-in any more */
  onSignedOut: () => void = () => {};

  get connected(): boolean { return this.ready; }

  private start(): void {
    if (this.started) return;
    this.started = true;
    this.open();
    this.loaded = onDevice<Waiting[]>('waiting', 'readonly', s => s.getAll()).then(kept => {
      const known = new Set(this.queue.map(w => w.id));
      this.queue = [...(kept || []).filter(w => !known.has(w.id)).sort((a, b) => a.at - b.at), ...this.queue];
      this.sendEntries();
    });
    globalThis.addEventListener?.('online', this.hurry);
    globalThis.document?.addEventListener('visibilitychange', this.hurry);
  }

  /** The phone is in use again: do not wait for the next try, and find out at once whether the old connection still lives. */
  private hurry = () => {
    if (globalThis.document?.hidden) return;
    if (this.ws?.readyState === 1) this.ping();
    else if (!this.ws) { clearTimeout(this.again); this.tries = 0; this.open(); }
  };

  private ping(): void {
    if (this.pong !== undefined) return;
    this.tell({ t: 'ping' });
    this.pong = setTimeout(() => this.drop(), PONG_WITHIN);
  }

  private open(): void {
    const ws = new WebSocket(`${serverAddress().replace(/^http/, 'ws')}/api/live`);
    this.ws = ws;
    // On a bad connection a try can hang for minutes.
    const hanging = setTimeout(() => { if (ws === this.ws && ws.readyState === 0) this.drop(); }, 10_000);
    ws.onopen = () => {
      clearTimeout(hanging);
      if (ws !== this.ws) return;
      this.ready = true;
      this.tries = 0;
      this.beat = setInterval(() => this.ping(), PING_EVERY);
      this.hello();
      this.ears.forEach((ear, l) => this.tell({ t: 'listen', l, q: ear.question }));
      this.asked.forEach(a => this.tell(a.message));
      this.sendEntries();
    };
    ws.onmessage = e => { if (ws === this.ws) this.hear(JSON.parse(String(e.data))); };
    ws.onclose = () => { clearTimeout(hanging); if (ws === this.ws) this.drop(); };
    ws.onerror = () => {};
  }

  private drop(): void {
    const ws = this.ws;
    const was = this.ready;
    this.ws = null;
    this.ready = false;
    this.underWay.clear();
    // With a new connection the whole queue is gone through again.
    this.asked.forEach((a, n) => { if (a.entry) this.asked.delete(n); });
    clearInterval(this.beat);
    clearTimeout(this.pong);
    this.pong = undefined;
    if (ws) { ws.onclose = null; try { ws.close(); } catch { /* already gone */ } }
    if (was) [...this.ears.values()].forEach(ear => ear.lost());
    if (!this.started) return;
    clearTimeout(this.again);
    this.again = setTimeout(() => this.open(), Math.min(5000, 500 * 2 ** this.tries++) * (0.7 + Math.random() * 0.6));
  }

  private tell(m: Data): void { if (this.ready && this.ws?.readyState === 1) this.ws.send(JSON.stringify(m)); }
  private hello(): void { this.tell({ t: 'hello', k: ++this.greeting, token: this.token }); }

  signedInAs(who: { token: string; uid: string } | null): void {
    if (this.token === (who?.token ?? null)) return;
    this.token = who?.token ?? null;
    this.uid = who?.uid ?? null;
    if (!this.started) return;
    this.hello();
    // What is followed belongs to the person, so the server is asked again in the new name.
    this.ears.forEach((ear, l) => this.tell({ t: 'listen', l, q: ear.question }));
    this.sendEntries();
  }

  private hear(m: Data): void {
    if (this.pong !== undefined) { clearTimeout(this.pong); this.pong = undefined; }
    if (m.t === 'hello') {
      if (m.k !== this.greeting) return; // somebody else has signed in meanwhile
      if (m.uid === null && this.token) this.onSignedOut();
      void startAfresh(m.epoch);
    } else if (m.l !== undefined) {
      const ear = this.ears.get(m.l);
      if (!ear) return;
      if (m.error) { this.ears.delete(m.l); ear.refused(new ServerError(m.error.code, m.error.message)); }
      else if (m.full) ear.full(m.full);
      else ear.change(m.up, m.gone);
    } else if (m.n !== undefined) {
      const a = this.asked.get(m.n);
      if (!a) return;
      this.asked.delete(m.n);
      clearTimeout(a.timer);
      if (m.error) a.fail(new ServerError(m.error.code, m.error.message));
      else a.done(m.ok);
    }
  }

  ask<T>(message: Data, patience: number | null = PATIENCE): Promise<T> {
    this.start();
    return new Promise((done, fail) => {
      const n = this.next++;
      const a = { message: { ...message, n }, done, fail, timer: undefined as ReturnType<typeof setTimeout> | undefined };
      if (patience !== null) {
        a.timer = setTimeout(() => { this.asked.delete(n); fail(new ServerError('unavailable', 'The server does not answer.')); }, patience);
      }
      this.asked.set(n, a);
      this.tell(a.message);
    });
  }

  listen(ear: Ear): () => void {
    this.start();
    const l = this.next++;
    this.ears.set(l, ear);
    this.tell({ t: 'listen', l, q: ear.question });
    return () => { if (this.ears.delete(l)) this.tell({ t: 'stop', l }); };
  }

  /** Resolves when the server has saved it, and fails only when the server refuses it. */
  async save(writes: Write[]): Promise<void> {
    this.start();
    const entry: Waiting = { id: newId(), uid: this.uid || '', at: Date.now(), writes: JSON.parse(JSON.stringify(writes)) };
    const saved = new Promise<void>((done, fail) => this.promises.set(entry.id, { done, fail }));
    this.queue.push(entry);
    void onDevice('waiting', 'readwrite', s => s.put(entry));
    await this.loaded;
    this.sendEntries();
    return saved;
  }

  get unsent(): number { return this.queue.length; }

  /** In the order they were typed, each only in the name of the person who typed it. The server knows an entry it already has by its id. */
  private sendEntries(): void {
    if (!this.ready) return;
    for (const entry of this.queue) {
      if (this.underWay.has(entry.id) || entry.uid !== (this.uid || '')) continue;
      this.underWay.add(entry.id);
      const n = this.next++;
      const message = { op: 'commit', id: entry.id, writes: entry.writes, n };
      const finish = () => {
        this.queue = this.queue.filter(w => w !== entry);
        this.underWay.delete(entry.id);
        void onDevice('waiting', 'readwrite', s => s.delete(entry.id));
        const p = this.promises.get(entry.id);
        this.promises.delete(entry.id);
        return p;
      };
      this.asked.set(n, {
        message,
        entry: true,
        done: () => finish()?.done(),
        fail: e => {
          if (e.code === 'unavailable') { setTimeout(() => { this.underWay.delete(entry.id); this.sendEntries(); }, 5000); return; }
          const p = finish();
          if (p) p.fail(e);
          else console.warn('The server refused an entry of an earlier visit:', entry.writes.map(w => `${w.col}/${w.id}`), e);
        }
      });
      this.tell(message);
    }
  }

  close(): void {
    this.started = false;
    clearTimeout(this.again);
    globalThis.removeEventListener?.('online', this.hurry);
    globalThis.document?.removeEventListener('visibilitychange', this.hurry);
    this.drop();
  }
}
