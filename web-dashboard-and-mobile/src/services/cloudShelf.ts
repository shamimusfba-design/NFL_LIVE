import {
  Firestore,
  Query,
  QueryDocumentSnapshot,
  collection,
  getCountFromServer,
  getDoc,
  getDocsFromServer,
  onSnapshot,
  query,
  where
} from 'firebase/firestore';
import { CloudReport, isLimitError } from './cloudWatch';
import { heardFromCloud } from './erpFeed';

/**
 * Records already read stay on this device, so that each one is paid for once and not at every opening.
 * Firebase gives 50,000 free reads a day to the whole factory together.
 *
 * A shelf holds the records of one collection. `cursor` is the moment up to which every change is known:
 * after that only records with a later time are asked for. `days` says when a past day was read in full.
 */
interface Shelf {
  records: Record<string, { id: string; date?: string }>;
  cursor: number;
  fullAt: number;
  days: Record<string, number>;
  /** When each record of today and yesterday was last changed, deleted ones included */
  seen?: Record<string, number>;
  checkedAt?: number;
}

const HOUR = 3600 * 1000;
/** Clocks of phones differ, and an entry can arrive a little after it was made. */
const OVERLAP = 10 * 60 * 1000;
/** How often the count of changes is compared with the cloud, and how much time one count covers */
const CHECK_EVERY = 2 * HOUR;
const CHECK_SPAN = 3 * HOUR;
/** After a longer pause it costs less to start again than to ask for every change since. */
const TOO_OLD = 36 * HOUR;
const KEEP_DAYS = 40;

const isoDay = (millis: number) => new Date(millis + 6 * HOUR).toISOString().slice(0, 10);
const plusDays = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 24 * HOUR).toISOString().slice(0, 10);

// ---- the device's own storage ----

let opening: Promise<IDBDatabase | null> | null = null;
function deviceDb(): Promise<IDBDatabase | null> {
  opening ||= new Promise(resolve => {
    try {
      const req = indexedDB.open('nfl-live-shelves', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('shelves');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return opening;
}

/** Without storage (a private window) everything still works, it only reads more. */
export async function readFromDevice<T>(key: string): Promise<T | null> {
  const db = await deviceDb();
  if (!db) return null;
  return new Promise(resolve => {
    try {
      const req = db.transaction('shelves').objectStore('shelves').get(key);
      req.onsuccess = () => resolve((req.result as T) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function keepOnDevice(key: string, value: unknown): Promise<void> {
  const db = await deviceDb();
  try {
    db?.transaction('shelves', 'readwrite').objectStore('shelves').put(value, key);
  } catch {
    // Storage full or refused: the next opening reads from the cloud again.
  }
}

export async function forgetOnDevice(): Promise<void> {
  shelves.clear();
  const db = await deviceDb();
  try {
    db?.transaction('shelves', 'readwrite').objectStore('shelves').clear();
  } catch {
    // Nothing kept
  }
}

const shelves = new Map<string, Promise<Shelf>>();
const saving = new Map<string, ReturnType<typeof setTimeout>>();

function openShelf(name: string): Promise<Shelf> {
  let shelf = shelves.get(name);
  if (!shelf) {
    shelf = readFromDevice<Shelf>(name).then(kept => kept || { records: {}, cursor: 0, fullAt: 0, days: {} });
    shelves.set(name, shelf);
  }
  return shelf;
}

function saveShelf(name: string, shelf: Shelf): void {
  clearTimeout(saving.get(name));
  saving.set(name, setTimeout(() => {
    const oldest = isoDay(Date.now() - KEEP_DAYS * 24 * HOUR);
    for (const [key, r] of Object.entries(shelf.records)) if (r.date && r.date < oldest) delete shelf.records[key];
    for (const [key, at] of Object.entries(shelf.seen || {})) if (at < Date.now() - TOO_OLD) delete shelf.seen![key];
    for (const day of Object.keys(shelf.days)) if (day < oldest) delete shelf.days[day];
    void keepOnDevice(name, shelf);
  }, 1500));
}

// ---- following a collection ----

export interface Followed<T extends { id: string }> {
  name: string;
  /** The field every save sets to the present time */
  changedField: string;
  toRecord: (d: QueryDocumentSnapshot) => T | null;
  /** What has to be known in full. `empty` is true when this device knows nothing yet. */
  full: (empty: boolean) => Query;
  /** How long a full reading is good for. 'count' asks only how many changes there were, and reads what is missing. */
  fullEveryHours: number | 'count';
  onRecords: (records: T[]) => void;
  onRemoved?: (ids: string[]) => void;
  /** The server has answered and everything is up to date */
  onSynced?: () => void;
}

/** Shows what the device has, then reads only what is new and goes on listening. */
export function follow<T extends { id: string; date?: string }>(db: Firestore, what: Followed<T>, report: CloudReport): () => void {
  let ended = false;
  let stop = () => {};
  const go = async () => {
    const shelf = await openShelf(what.name);
    if (ended) return;
    const known = Object.values(shelf.records) as T[];
    if (known.length > 0) what.onRecords(known);

    const take = (docs: QueryDocumentSnapshot[]) => {
      heardFromCloud(what.name, docs);
      const fresh: T[] = [];
      const gone: string[] = [];
      docs.forEach(d => {
        const record = what.toRecord(d);
        const at = Number(d.data()[what.changedField]);
        if (at > 0) (shelf.seen ||= {})[d.id] = at;
        if (record) {
          // Saved again from a phone that did not know the first entry: the new one takes its place.
          const before = shelf.records[d.id]?.id;
          if (before && before !== record.id) gone.push(before);
          shelf.records[d.id] = record;
          fresh.push(record);
        } else {
          gone.push(shelf.records[d.id]?.id || String(d.data().id || d.id));
          delete shelf.records[d.id];
        }
      });
      if (gone.length > 0) what.onRemoved?.(gone);
      if (fresh.length > 0) what.onRecords(fresh);
    };

    const started = Date.now();
    const unknown = started - shelf.cursor > TOO_OLD;
    const since = unknown ? started : shelf.cursor;
    let due = unknown || (what.fullEveryHours !== 'count' && started - shelf.fullAt > what.fullEveryHours * HOUR);
    const readInFull = async () => {
      const all = await getDocsFromServer(what.full(unknown));
      if (ended) return;
      if (unknown) {
        shelf.days = {};
        shelf.seen = {};
        shelf.checkedAt = started;
      }
      take(all.docs);
      shelf.fullAt = started;
      due = false;
    };
    // Without a connection the listener below waits for it, and the full reading follows then.
    if (due) await readInFull().catch(e => { if (isLimitError(e)) throw e; });
    if (ended) return;

    // An entry typed without internet arrives late, with the time it was typed. One count for every three hours
    // finds it; the old way was to read the whole day again.
    const changedBetween = (from: number, to: number) =>
      query(collection(db, what.name), where(what.changedField, '>', from), where(what.changedField, '<=', to));
    const lookForLateOnes = async () => {
      const now = Date.now();
      const midnight = Date.parse(`${isoDay(now)}T00:00:00+06:00`);
      const end = since - OVERLAP;
      const spans: Array<[number, number]> = [];
      if ((shelf.checkedAt || 0) < midnight) spans.push([midnight - 24 * HOUR, Math.min(midnight, end)]);
      for (let from = midnight; from < end; from += CHECK_SPAN) spans.push([from, Math.min(from + CHECK_SPAN, end)]);
      await Promise.all(spans.map(async ([from, to]) => {
        const known = () => Object.entries(shelf.seen || {}).filter(([, at]) => at > from && at <= to).map(([key]) => key);
        const there = (await getCountFromServer(changedBetween(from, to))).data().count;
        if (ended || there === known().length) return;
        const all = await getDocsFromServer(changedBetween(from, to));
        if (ended) return;
        known().forEach(key => delete shelf.seen![key]);
        take(all.docs);
      }));
      if (ended) return;
      shelf.checkedAt = now;
      saveShelf(what.name, shelf);
    };
    let checking = what.fullEveryHours === 'count' && !unknown && started - (shelf.checkedAt || 0) > CHECK_EVERY;

    // Firestore names a change only once. When it came with its own copy, which is passed over here, the server's
    // answer after it no longer calls it a change, so then every record of that answer is taken.
    let passedOver = true;
    stop = onSnapshot(
      query(collection(db, what.name), where(what.changedField, '>', since - OVERLAP)),
      { includeMetadataChanges: true },
      async snap => {
        if (snap.metadata.fromCache) {
          report.cached();
          passedOver = true;
          return;
        }
        const changes = snap.docChanges({ includeMetadataChanges: true });
        const there = passedOver ? snap.docs : changes.filter(c => c.type !== 'removed').map(c => c.doc);
        passedOver = false;
        // What this device itself is still sending is shown by the screen that saved it.
        const settled = (d: QueryDocumentSnapshot) => !d.metadata.hasPendingWrites;
        take(there.filter(settled));
        const lost = changes.filter(c => c.type === 'removed').map(c => c.doc).filter(settled);
        if (lost.length > 20) {
          // Many at once: the Admin has emptied the database.
          what.onRemoved?.(lost.map(d => shelf.records[d.id]?.id || d.id));
          lost.forEach(d => delete shelf.records[d.id]);
        } else {
          lost.forEach(async d => {
            const now = await getDoc(d.ref).catch(() => null);
            if (!now || ended) return;
            if (now.exists()) take([now as QueryDocumentSnapshot]);
            else {
              what.onRemoved?.([shelf.records[d.id]?.id || d.id]);
              delete shelf.records[d.id];
              delete shelf.seen?.[d.id];
            }
            saveShelf(what.name, shelf);
          });
        }
        const heardAt = Date.now();
        if (due) {
          try {
            await readInFull();
          } catch (error) {
            if (!ended) report.stopped(error);
            return;
          }
          if (ended) return;
        }
        shelf.cursor = heardAt;
        saveShelf(what.name, shelf);
        report.live();
        what.onSynced?.();
        if (checking) {
          checking = false;
          lookForLateOnes().catch(error => { if (!ended && isLimitError(error)) report.stopped(error); });
        }
      },
      report.stopped
    );
  };
  go().catch(error => { if (!ended) report.stopped(error); });
  return () => {
    ended = true;
    stop();
  };
}

// ---- past days ----

/** A past day is settled once it was read after 2 PM of the next day. Before that it is read again after some hours. */
const isKnown = (day: string, readAt: number | undefined, now: number) =>
  readAt !== undefined && (readAt >= Date.parse(`${plusDays(day, 1)}T14:00:00+06:00`) || now - readAt < 4 * HOUR);

/** Days in a row are asked for together, at most three: a very large answer can break off on a phone's connection. */
function ranges(days: string[]): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  [...days].sort().forEach(day => {
    const last = out[out.length - 1];
    if (last && plusDays(last[1], 1) === day && plusDays(last[0], 2) >= day) last[1] = day;
    else out.push([day, day]);
  });
  return out;
}

export class ManyReads extends Error {
  constructor(public reads: number) {
    super(`${reads} records`);
  }
}

/**
 * All records of past days, from the device where it has them. Throws ManyReads when the cloud would have to be
 * asked for more than `limit` records, so that the person can decide.
 */
export async function pastDays<T extends { id: string; date?: string }>(
  db: Firestore,
  wanted: Array<{ name: string; toRecord: (d: QueryDocumentSnapshot) => T | null }>,
  days: string[],
  limit: number
): Promise<T[][]> {
  const now = Date.now();
  const plan = await Promise.all(wanted.map(async w => {
    const shelf = await openShelf(w.name);
    return { ...w, shelf, missing: ranges(days.filter(d => !isKnown(d, shelf.days[d], now))) };
  }));
  const between = (name: string, [a, b]: [string, string]) => query(collection(db, name), where('date', '>=', a), where('date', '<=', b));
  const pieces = plan.flatMap(p => p.missing.map(range => ({ ...p, range })));
  if (pieces.length > 0 && Number.isFinite(limit)) {
    // One count for the whole stretch costs less than one for each piece. It can only be too high.
    const counts = await Promise.all(plan.filter(p => p.missing.length > 0).map(p =>
      getCountFromServer(between(p.name, [p.missing[0][0], p.missing[p.missing.length - 1][1]]))
    ));
    const reads = counts.reduce((sum, c) => sum + c.data().count, 0);
    if (reads > limit) throw new ManyReads(reads);
  }
  // Every piece is kept as soon as it has arrived, so that a second try goes on where the first one stopped.
  const next = async (): Promise<void> => {
    const piece = pieces.shift();
    if (!piece) return;
    const { shelf, name, range: [a, b] } = piece;
    const snap = await getDocsFromServer(between(name, [a, b]));
    for (const [key, r] of Object.entries(shelf.records)) if (r.date && r.date >= a && r.date <= b) delete shelf.records[key];
    snap.docs.forEach(d => {
      const record = piece.toRecord(d);
      if (record) shelf.records[d.id] = record;
    });
    for (let day = a; day <= b; day = plusDays(day, 1)) shelf.days[day] = now;
    saveShelf(name, shelf);
    return next();
  };
  await Promise.all([next(), next(), next()]);
  const asked = new Set(days);
  return plan.map(p => Object.values(p.shelf.records).filter(r => r.date && asked.has(r.date)) as T[]);
}
