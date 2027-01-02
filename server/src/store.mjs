/** The records: one SQLite file. A record is a JSON text under its collection and id, with the field names it had in Firestore. */
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export class Refused extends Error {
  constructor(code, message) { super(message || code); this.code = code; }
}

const INDEXED = ['date', 'timestamp', 'snapshotTimestamp', 'startTimeMillis', 'endTimeMillis', 'createdMillis', 'updatedMillis'];
const OPS = { '==': '=', '<': '<', '<=': '<=', '>': '>', '>=': '>=' };
const isMap = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const has = (o, k) => isMap(o) && Object.hasOwn(o, k);

/** Firestore's merge: maps are merged field by field, everything else (lists and empty maps too) takes the old value's place. */
export function mergeInto(old, fresh) {
  const out = { ...old };
  for (const [k, v] of Object.entries(fresh)) {
    if (k === '__proto__') continue;
    out[k] = isMap(v) && Object.keys(v).length > 0 ? mergeInto(isMap(out[k]) ? out[k] : {}, v) : v;
  }
  return out;
}

const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** A comparison only ever matches values of the same type, and never a record without the field. */
export function matches(q, data) {
  for (const [field, op, want] of q.where) {
    if (!has(data, field)) return false;
    const v = data[field];
    if (op === 'in') { if (!want.includes(v)) return false; continue; }
    if (op === '==') { if (v !== want) return false; continue; }
    if (v === null || typeof v !== typeof want) return false;
    const c = compare(v, want);
    if (!(op === '<' ? c < 0 : op === '<=' ? c <= 0 : op === '>' ? c > 0 : c >= 0)) return false;
  }
  return q.orderBy.every(([field]) => has(data, field));
}

/** Checks what came over the network, so that nothing but a plain question reaches the database. */
export function readQuery(q) {
  const bad = () => new Refused('invalid-argument', 'This question cannot be answered.');
  const plain = v => v === null || ['string', 'number', 'boolean'].includes(typeof v);
  if (!isMap(q) || typeof q.col !== 'string') throw bad();
  const where = q.where ?? [], orderBy = q.orderBy ?? [], limit = q.limit ?? null;
  if (!Array.isArray(where) || !Array.isArray(orderBy) || where.length > 20 || orderBy.length > 5) throw bad();
  for (const w of where) {
    if (!Array.isArray(w) || !/^\w{1,60}$/.test(w[0])) throw bad();
    if (w[1] === 'in' ? !(Array.isArray(w[2]) && w[2].length <= 100 && w[2].every(plain)) : !(w[1] in OPS && plain(w[2]))) throw bad();
  }
  for (const o of orderBy) if (!Array.isArray(o) || !/^\w{1,60}$/.test(o[0]) || !['asc', 'desc'].includes(o[1])) throw bad();
  if (limit !== null && !(Number.isInteger(limit) && limit > 0)) throw bad();
  return { col: q.col, where, orderBy, limit };
}

export function checkPath(col, id) {
  if (typeof col !== 'string' || !/^\w{1,60}$/.test(col) || typeof id !== 'string' || !id || id.length > 500 || id.includes('/')) {
    throw new Refused('invalid-argument', 'This is not a valid record name.');
  }
}

export class Store {
  constructor(file) {
    if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    // FULL: a saved entry is on the disk before the phone hears that it is saved, also when the power goes off.
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS docs (col TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, rev INTEGER NOT NULL, PRIMARY KEY (col, id)) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS settings (name TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS done (id TEXT PRIMARY KEY, at INTEGER NOT NULL) WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS docs_line ON docs (col, json_extract(data, '$.lineId'), json_extract(data, '$.date'));
      ${INDEXED.map(f => `CREATE INDEX IF NOT EXISTS docs_${f} ON docs (col, json_extract(data, '$.${f}'));`).join('\n')}`);
    this.prepared = new Map();
    this.rev = Number(this.sql('SELECT COALESCE(MAX(rev), 0) AS r FROM docs').get().r);
  }

  /** Changes when the database is filled anew, so that devices throw away what they kept of the old one. */
  get epoch() {
    return this.sql("SELECT value FROM settings WHERE name = 'epoch'").get()?.value ?? this.newEpoch();
  }
  newEpoch() {
    const epoch = randomUUID();
    this.sql("INSERT OR REPLACE INTO settings (name, value) VALUES ('epoch', ?)").run(epoch);
    return epoch;
  }

  sql(text) {
    let s = this.prepared.get(text);
    if (!s) this.prepared.set(text, s = this.db.prepare(text));
    return s;
  }

  get(col, id) {
    const row = this.sql('SELECT data, rev FROM docs WHERE col = ? AND id = ?').get(col, id);
    return row ? { id, data: JSON.parse(row.data), rev: Number(row.rev) } : null;
  }

  /** SQLite narrows it down with its indexes; `matches` then decides. */
  query(q) {
    const parts = ['col = ?'], values = [q.col];
    for (const [field, op, v] of q.where) {
      const at = `json_extract(data, '$.${field}')`;
      if (op === 'in') {
        if (!v.every(x => typeof x === 'string')) continue;
        parts.push(`${at} IN (${v.map(() => '?').join(', ') || 'NULL'})`);
        values.push(...v);
      } else if (typeof v === 'string' || typeof v === 'number') {
        parts.push(`${at} ${OPS[op]} ?`);
        values.push(v);
      }
    }
    const found = this.sql(`SELECT id, data, rev FROM docs WHERE ${parts.join(' AND ')}`).all(...values)
      .map(r => ({ id: r.id, data: JSON.parse(r.data), rev: Number(r.rev) }))
      .filter(r => matches(q, r.data));
    const order = q.orderBy.length > 0 ? q.orderBy : [...new Set(q.where.filter(w => !['==', 'in'].includes(w[1])).map(w => w[0]))].map(f => [f, 'asc']);
    found.sort((a, b) => {
      for (const [f, dir] of order) {
        const c = compare(a.data[f], b.data[f]);
        if (c) return dir === 'desc' ? -c : c;
      }
      return order.at(-1)?.[1] === 'desc' ? compare(b.id, a.id) : compare(a.id, b.id);
    });
    return q.limit ? found.slice(0, q.limit) : found;
  }

  inOneGo(work) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const out = work();
      this.db.exec('COMMIT');
      return out;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }

  /**
   * Saves all of `writes` or none. `allowed(write, before, after)` is the rules' answer. A commit that was already saved (the phone did not hear
   * the answer and sends it again) changes nothing. Gives back what changed.
   */
  commit({ id, writes, expected = [] }, allowed, now = Date.now()) {
    return this.inOneGo(() => {
      if (id && this.sql('SELECT 1 FROM done WHERE id = ?').get(id)) return [];
      for (const e of expected) {
        if ((this.get(e.col, e.id)?.rev ?? 0) !== e.rev) throw new Refused('aborted', 'Somebody else has changed this in between.');
      }
      const planned = new Map();
      for (const w of writes) {
        checkPath(w.col, w.id);
        const key = `${w.col}/${w.id}`;
        const before = planned.has(key) ? planned.get(key).after : this.get(w.col, w.id)?.data ?? null;
        if (w.op === 'set' && !isMap(w.data)) throw new Refused('invalid-argument', 'A record must have fields.');
        const after = w.op === 'delete' ? null : w.merge ? mergeInto(before ?? {}, w.data) : mergeInto({}, w.data);
        if (!allowed(w, before, after)) throw new Refused('permission-denied', 'Missing or insufficient permissions.');
        planned.set(key, { col: w.col, id: w.id, before: planned.has(key) ? planned.get(key).before : before, after });
      }
      const changes = [...planned.values()];
      for (const c of changes) {
        if (c.after) {
          c.rev = ++this.rev;
          this.sql('INSERT INTO docs (col, id, data, rev) VALUES (?, ?, ?, ?) ON CONFLICT (col, id) DO UPDATE SET data = excluded.data, rev = excluded.rev')
            .run(c.col, c.id, JSON.stringify(c.after), c.rev);
        } else {
          this.sql('DELETE FROM docs WHERE col = ? AND id = ?').run(c.col, c.id);
        }
      }
      if (id) this.sql('INSERT INTO done (id, at) VALUES (?, ?)').run(id, now);
      return changes;
    });
  }

  tidy(now = Date.now()) {
    this.sql('DELETE FROM done WHERE at < ?').run(now - 60 * 86400_000);
  }

  close() { this.db.close(); }
}
