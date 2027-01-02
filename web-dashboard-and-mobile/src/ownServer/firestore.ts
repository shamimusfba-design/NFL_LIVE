/**
 * Stands in for 'firebase/firestore' on the company's own server: the same calls, as far as this app uses them.
 * Different on purpose: an entry that is still on its way is not mixed into the lists that are followed, as the screens show it themselves.
 */
import { type FirebaseApp, getApp } from './app';
import { getAuth } from './auth';
import { type Data, type Link, type Question, type Row, ServerError, type Write, keepDoc, keptDoc } from './link';

export class Firestore { constructor(public link: Link) {} }
const stores = new Map<FirebaseApp, Firestore>();
export function getFirestore(app: FirebaseApp = getApp(), _database?: string): Firestore {
  let db = stores.get(app);
  if (!db) {
    getAuth(app); // whoever is signed in on this device is who asks
    stores.set(app, db = new Firestore(app.link));
  }
  return db;
}
export const initializeFirestore = (app: FirebaseApp, _settings: unknown, database?: string) => getFirestore(app, database);
export const persistentLocalCache = (_: unknown) => ({});
export const persistentMultipleTabManager = () => ({});

// ---- names of records and questions ----

export class DocumentReference {
  constructor(public firestore: Firestore, public col: string, public id: string) {}
  get path() { return `${this.col}/${this.id}`; }
}
type Filter = [string, string, unknown];
type Order = [string, 'asc' | 'desc'];
export class Query {
  constructor(public firestore: Firestore, public col: string, public filters: Filter[] = [], public orders: Order[] = [], public most: number | null = null) {}
  get question(): Question { return { col: this.col, where: this.filters, orderBy: this.orders, limit: this.most }; }
}
type Part = (q: Query) => Query;

export const collection = (db: Firestore, name: string) => new Query(db, name);
export const doc = (db: Firestore, col: string, id: string) => {
  if (!col || !id || id.includes('/')) throw new ServerError('invalid-argument', `Not a valid record name: ${col}/${id}`);
  return new DocumentReference(db, col, id);
};
export const where = (field: string, op: string, value: unknown): Part => {
  if (value === undefined) throw new ServerError('invalid-argument', `No value to compare ${field} with.`);
  return q => new Query(q.firestore, q.col, [...q.filters, [field, op, value]], q.orders, q.most);
};
export const orderBy = (field: string, direction: 'asc' | 'desc' = 'asc'): Part => q => new Query(q.firestore, q.col, q.filters, [...q.orders, [field, direction]], q.most);
export const limit = (most: number): Part => q => new Query(q.firestore, q.col, q.filters, q.orders, most);
export const query = (q: Query, ...parts: Part[]) => parts.reduce((now, part) => part(now), q);

// ---- answers ----

interface Metadata { fromCache: boolean; hasPendingWrites: boolean }
const fromServer: Metadata = { fromCache: false, hasPendingWrites: false };
const fromDevice: Metadata = { fromCache: true, hasPendingWrites: false };
const copy = <T,>(v: T): T => (v === null || typeof v !== 'object' ? v : structuredClone(v));

export class DocumentSnapshot {
  constructor(public ref: DocumentReference, private fields: Data | null, public metadata: Metadata) {}
  get id() { return this.ref.id; }
  exists(): boolean { return this.fields !== null; }
  data(): any { return this.fields === null ? undefined : copy(this.fields); }
}
export class QueryDocumentSnapshot extends DocumentSnapshot {}
interface DocumentChange { type: 'added' | 'modified' | 'removed'; doc: QueryDocumentSnapshot }

export class QuerySnapshot {
  constructor(public docs: QueryDocumentSnapshot[], public metadata: Metadata, private changes: DocumentChange[]) {}
  get size() { return this.docs.length; }
  get empty() { return this.docs.length === 0; }
  forEach(act: (d: QueryDocumentSnapshot) => void) { this.docs.forEach(act); }
  docChanges(_options?: unknown): DocumentChange[] { return this.changes; }
}

const compare = (a: any, b: any) => (a < b ? -1 : a > b ? 1 : 0);
/** The server's order (Store.query there), kept up while single changes come in. */
function sorter(q: Query): (a: Row, b: Row) => number {
  const orders: Order[] = q.orders.length > 0 ? q.orders
    : [...new Set(q.filters.filter(f => !['==', 'in'].includes(f[1])).map(f => f[0]))].map(f => [f, 'asc']);
  const down = orders[orders.length - 1]?.[1] === 'desc';
  return (a, b) => {
    for (const [f, dir] of orders) {
      const c = compare(a.data[f], b.data[f]);
      if (c) return dir === 'desc' ? -c : c;
    }
    return down ? compare(b.id, a.id) : compare(a.id, b.id);
  };
}
const snapshotOf = (q: Query, rows: Row[]) => {
  const docs = rows.map(r => new QueryDocumentSnapshot(new DocumentReference(q.firestore, q.col, r.id), r.data, fromServer));
  return new QuerySnapshot(docs, fromServer, docs.map(d => ({ type: 'added', doc: d })));
};

// ---- asking once ----

export async function getDocFromServer(ref: DocumentReference): Promise<DocumentSnapshot> {
  const { doc: row } = await ref.firestore.link.ask<{ doc: Row | null }>({ op: 'get', col: ref.col, id: ref.id });
  keepDoc(ref.path, row && row.data);
  return new DocumentSnapshot(ref, row && row.data, fromServer);
}
/** When the server does not answer, what this device knew last. */
export async function getDoc(ref: DocumentReference): Promise<DocumentSnapshot> {
  try {
    return await getDocFromServer(ref);
  } catch (e) {
    const kept = (e as ServerError).code === 'unavailable' ? await keptDoc(ref.path) : undefined;
    if (kept === undefined) throw e;
    return new DocumentSnapshot(ref, kept, fromDevice);
  }
}
export async function getDocsFromServer(q: Query): Promise<QuerySnapshot> {
  return snapshotOf(q, (await q.firestore.link.ask<{ docs: Row[] }>({ op: 'query', q: q.question }, 60_000)).docs);
}
export const getDocs = getDocsFromServer;
export async function getCountFromServer(q: Query): Promise<{ data: () => { count: number } }> {
  const { count } = await q.firestore.link.ask<{ count: number }>({ op: 'count', q: q.question });
  return { data: () => ({ count }) };
}

// ---- following ----

type SnapshotOptions = { includeMetadataChanges?: boolean };
/** How long a page waits for the server before it hears that there is no connection. */
const SILENCE = 4000;

export function onSnapshot(what: DocumentReference, next: (s: DocumentSnapshot) => void, failed?: (e: Error) => void): () => void;
export function onSnapshot(what: DocumentReference, options: SnapshotOptions, next: (s: DocumentSnapshot) => void, failed?: (e: Error) => void): () => void;
export function onSnapshot(what: Query, next: (s: QuerySnapshot) => void, failed?: (e: Error) => void): () => void;
export function onSnapshot(what: Query, options: SnapshotOptions, next: (s: QuerySnapshot) => void, failed?: (e: Error) => void): () => void;
export function onSnapshot(what: Query | DocumentReference, ...rest: any[]): () => void {
  const options: SnapshotOptions = typeof rest[0] === 'function' ? {} : rest.shift();
  const [next, failed] = rest as [(s: any) => void, ((e: Error) => void) | undefined];
  const one = what instanceof DocumentReference;
  const rows = new Map<string, Row>();
  let order = one ? () => 0 : sorter(what);
  let told = new Map<string, Row>();
  let answered = false;
  let ended = false;
  let lastMetadata: Metadata | null = null;

  const tell = (metadata: Metadata) => {
    lastMetadata = metadata;
    if (one) {
      const row = rows.get(what.id);
      next(new DocumentSnapshot(what, row ? row.data : null, metadata));
      return;
    }
    const snap = (r: Row) => new QueryDocumentSnapshot(new DocumentReference(what.firestore, what.col, r.id), r.data, metadata);
    const now = [...rows.values()].sort(order);
    const changes: DocumentChange[] = [];
    told.forEach((r, id) => { if (!rows.has(id)) changes.push({ type: 'removed', doc: snap(r) }); });
    now.forEach(r => {
      const before = told.get(r.id);
      if (!before) changes.push({ type: 'added', doc: snap(r) });
      else if (before.rev !== r.rev) changes.push({ type: 'modified', doc: snap(r) });
    });
    // As in Firestore: an answer that changes nothing is only told to those who asked for it, or when it is the first.
    if (answered && changes.length === 0 && !options.includeMetadataChanges) return;
    told = new Map(rows);
    next(new QuerySnapshot(now.map(snap), metadata, changes));
  };
  const silent = setTimeout(async () => {
    if (answered || ended) return;
    if (one) {
      const kept = await keptDoc(what.path);
      if (answered || ended) return;
      if (kept) rows.set(what.id, { id: what.id, data: kept, rev: -1 });
    }
    tell(fromDevice);
  }, SILENCE);

  const stop = what.firestore.link.listen({
    question: one ? { col: what.col, id: what.id } : what.question,
    full: list => {
      const before = rows.get(list[0]?.id);
      rows.clear();
      list.forEach(r => rows.set(r.id, r));
      clearTimeout(silent);
      if (one) {
        keepDoc(what.path, list[0]?.data ?? null);
        const same = answered && before?.rev === list[0]?.rev && !options.includeMetadataChanges;
        answered = true;
        if (same) return;
      }
      tell(fromServer);
      answered = true;
    },
    change: (up, gone) => {
      gone.forEach(id => rows.delete(id));
      up.forEach(r => rows.set(r.id, r));
      if (one) keepDoc(what.path, rows.get(what.id)?.data ?? null);
      tell(fromServer);
    },
    lost: () => { if (answered && options.includeMetadataChanges && !lastMetadata?.fromCache) tell(fromDevice); },
    refused: e => {
      clearTimeout(silent);
      ended = true;
      if (failed) failed(e);
      else console.warn('A followed list was refused:', e);
    }
  });
  return () => {
    ended = true;
    clearTimeout(silent);
    stop();
  };
}

// ---- saving ----

const setting = (ref: DocumentReference, data: Data, options?: { merge?: boolean }): Write => ({ op: 'set', col: ref.col, id: ref.id, data, merge: !!options?.merge });
const deleting = (ref: DocumentReference): Write => ({ op: 'delete', col: ref.col, id: ref.id });

export const setDoc = (ref: DocumentReference, data: Data, options?: { merge?: boolean }): Promise<void> => ref.firestore.link.save([setting(ref, data, options)]);
/** Only for records that exist already; used by the tests of the rules. */
export const updateDoc = async (ref: DocumentReference, data: Data): Promise<void> => {
  if (!(await getDocFromServer(ref)).exists()) throw new ServerError('not-found');
  return setDoc(ref, data, { merge: true });
};
export const deleteDoc = (ref: DocumentReference): Promise<void> => ref.firestore.link.save([deleting(ref)]);

export function writeBatch(db: Firestore) {
  const writes: Write[] = [];
  const batch = {
    set: (ref: DocumentReference, data: Data, options?: { merge?: boolean }) => { writes.push(setting(ref, data, options)); return batch; },
    delete: (ref: DocumentReference) => { writes.push(deleting(ref)); return batch; },
    commit: (): Promise<void> => (writes.length ? db.link.save(writes) : Promise.resolve())
  };
  return batch;
}

export interface Transaction {
  get: (ref: DocumentReference) => Promise<DocumentSnapshot>;
  set: (ref: DocumentReference, data: Data, options?: { merge?: boolean }) => Transaction;
  delete: (ref: DocumentReference) => Transaction;
}
/** Runs again when somebody else changed what was read in between. Needs the connection, and is never kept for later. */
export async function runTransaction<T>(db: Firestore, work: (t: Transaction) => Promise<T>): Promise<T> {
  for (let go = 1; ; go++) {
    const expected = new Map<string, { col: string; id: string; rev: number }>();
    const writes: Write[] = [];
    const t: Transaction = {
      get: async ref => {
        const { doc: row } = await db.link.ask<{ doc: Row | null }>({ op: 'get', col: ref.col, id: ref.id });
        expected.set(ref.path, { col: ref.col, id: ref.id, rev: row?.rev ?? 0 });
        return new DocumentSnapshot(ref, row && row.data, fromServer);
      },
      set: (ref, data, options) => { writes.push(setting(ref, data, options)); return t; },
      delete: ref => { writes.push(deleting(ref)); return t; }
    };
    const out = await work(t);
    if (writes.length === 0) return out;
    try {
      await db.link.ask({ op: 'commit', id: `t-${crypto.getRandomValues(new Uint32Array(4)).join('-')}`, writes, expected: [...expected.values()] });
      return out;
    } catch (e) {
      if ((e as ServerError).code !== 'aborted' || go === 5) throw e;
    }
  }
}
