/** Sign-in: who has which password, and which devices are signed in. Passwords are kept as scrypt hashes only. */
import { createCipheriv, createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { Refused } from './store.mjs';

const derive = promisify(scrypt);
const OURS = { N: 2 ** 15, r: 8, p: 1, maxmem: 128 * 1024 * 1024 };
const hashOf = async (password, salt) => (await derive(password.normalize('NFKC'), Buffer.from(salt, 'base64'), 32, OURS)).toString('base64');
const same = (a, b) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };
const digest = token => createHash('sha256').update(token).digest('hex');

/** Firebase's own variant of scrypt (github.com/firebase/scrypt): the derived key locks the project's signer key, and that is the hash. */
export async function firebaseHash(password, salt, { signerKey, saltSeparator, rounds, memCost }) {
  const N = 2 ** Number(memCost), r = Number(rounds);
  const key = await derive(password, Buffer.concat([Buffer.from(salt, 'base64'), Buffer.from(saltSeparator, 'base64')]), 64, { N, r, p: 1, maxmem: 256 * N * r });
  const cipher = createCipheriv('aes-256-ctr', key.subarray(0, 32), Buffer.alloc(16));
  return Buffer.concat([cipher.update(Buffer.from(signerKey, 'base64')), cipher.final()]).toString('base64');
}

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const newUid = () => Array.from(randomBytes(28), b => LETTERS[b % LETTERS.length]).join('');
/** All accounts of one person (id, id.v2, id.v3 …) count together: the app tries them one after the other. */
const personOf = email => email.replace(/(\.v\d+)?@/, '@');

const WINDOW = 15 * 60_000;
/** The app tries up to six accounts for one typed password, so this is about ten wrong passwords. */
const MOST_FAILS = 60;
const MOST_NEW_PER_HOUR = 200;

export class Accounts {
  constructor(store) {
    this.store = store;
    this.fails = new Map();
    this.created = [];
    store.db.exec(`CREATE TABLE IF NOT EXISTS accounts (uid TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, hash TEXT NOT NULL, salt TEXT NOT NULL,
        kind TEXT NOT NULL, disabled INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, uid TEXT NOT NULL, created INTEGER NOT NULL, seen INTEGER NOT NULL);`);
  }

  firebaseParameters() {
    const row = this.store.sql("SELECT value FROM settings WHERE name = 'firebase_hash'").get();
    return row ? JSON.parse(row.value) : null;
  }
  setFirebaseParameters(p) {
    this.store.sql("INSERT OR REPLACE INTO settings (name, value) VALUES ('firebase_hash', ?)").run(JSON.stringify(p));
  }

  byEmail(email) { return this.store.sql('SELECT * FROM accounts WHERE email = ?').get(email.trim().toLowerCase()); }

  #read(email, password) {
    if (typeof email !== 'string' || typeof password !== 'string' || email.length > 200 || password.length > 200) throw new Refused('auth/invalid-credential');
    const clean = email.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+$/.test(clean)) throw new Refused('auth/invalid-email');
    return clean;
  }

  #session(account, now = Date.now()) {
    const token = randomBytes(32).toString('base64url');
    this.store.sql('INSERT INTO sessions (token, uid, created, seen) VALUES (?, ?, ?, ?)').run(digest(token), account.uid, now, now);
    return { token, uid: account.uid, email: account.email };
  }

  async signIn(rawEmail, password, now = Date.now()) {
    const email = this.#read(rawEmail, password);
    const person = personOf(email);
    const fails = (this.fails.get(person) || []).filter(t => t > now - WINDOW);
    if (fails.length >= MOST_FAILS) throw new Refused('auth/too-many-requests');
    // Counted before the slow part, so that many tries at the same moment are counted too.
    this.fails.set(person, [...fails, now]);
    const account = this.byEmail(email);
    if (!account || !account.hash || !(await this.#fits(account, password))) throw new Refused('auth/invalid-credential');
    if (account.disabled) throw new Refused('auth/user-disabled');
    this.fails.delete(person);
    if (account.kind === 'firebase') await this.#keep(account.uid, password);
    return this.#session(account, now);
  }

  async #fits(account, password) {
    if (account.kind !== 'firebase') return same(await hashOf(password, account.salt), account.hash);
    const p = this.firebaseParameters();
    return !!p && same(await firebaseHash(password, account.salt, p), account.hash);
  }

  async #keep(uid, password) {
    const salt = randomBytes(16).toString('base64');
    const hash = await hashOf(password, salt);
    this.store.sql("UPDATE accounts SET hash = ?, salt = ?, kind = 'scrypt' WHERE uid = ?").run(hash, salt, uid);
  }

  /** Employees' accounts only, as the app makes them: id@staff.nfl-live.app. What the person may do is decided by the Admin's approval. */
  async signUp(rawEmail, password, now = Date.now()) {
    const email = this.#read(rawEmail, password);
    if (!email.endsWith('@staff.nfl-live.app')) throw new Refused('auth/operation-not-allowed');
    if (password.length < 6) throw new Refused('auth/weak-password');
    if (this.byEmail(email)) throw new Refused('auth/email-already-in-use');
    this.created = this.created.filter(t => t > now - 3600_000);
    if (this.created.length >= MOST_NEW_PER_HOUR) throw new Refused('auth/too-many-requests');
    this.created.push(now);
    return this.#session(await this.add(email, password, now), now);
  }

  async add(email, password, now = Date.now(), uid = newUid()) {
    const salt = randomBytes(16).toString('base64');
    const hash = await hashOf(password, salt);
    const row = this.store.sql("INSERT INTO accounts (uid, email, hash, salt, kind, created) VALUES (?, ?, ?, ?, 'scrypt', ?) ON CONFLICT DO NOTHING").run(uid, email, hash, salt, now);
    if (!row.changes) throw new Refused('auth/email-already-in-use');
    return { uid, email };
  }

  async setPassword(email, password) {
    const account = this.byEmail(email);
    if (!account) throw new Refused('auth/user-not-found');
    await this.#keep(account.uid, password);
    this.store.sql('DELETE FROM sessions WHERE uid = ?').run(account.uid);
    return account.uid;
  }

  /** From `firebase auth:export`: the account as it is in Firebase takes the place of the one here. */
  importFirebase({ localId, email, passwordHash, salt, disabled, createdAt }) {
    const clean = email.trim().toLowerCase();
    this.store.sql('DELETE FROM accounts WHERE email = ? AND uid <> ?').run(clean, localId);
    const known = this.store.sql('SELECT kind FROM accounts WHERE uid = ?').get(localId);
    if (known) {
      this.store.sql('UPDATE accounts SET email = ?, hash = ?, salt = ?, kind = ?, disabled = ? WHERE uid = ?').run(clean, passwordHash || '', salt || '', 'firebase', disabled ? 1 : 0, localId);
    } else {
      this.store.sql("INSERT INTO accounts (uid, email, hash, salt, kind, disabled, created) VALUES (?, ?, ?, ?, 'firebase', ?, ?)")
        .run(localId, clean, passwordHash || '', salt || '', disabled ? 1 : 0, Number(createdAt) || Date.now());
    }
  }

  /** The account a device is signed in with, or null. */
  whoIs(token, now = Date.now()) {
    if (typeof token !== 'string' || !token) return null;
    const row = this.store.sql('SELECT s.token, s.seen, a.uid, a.email FROM sessions s JOIN accounts a ON a.uid = s.uid WHERE s.token = ? AND a.disabled = 0').get(digest(token));
    if (!row) return null;
    if (now - row.seen > 3600_000) this.store.sql('UPDATE sessions SET seen = ? WHERE token = ?').run(now, row.token);
    return { uid: row.uid, email: row.email };
  }

  signOut(token) { this.store.sql('DELETE FROM sessions WHERE token = ?').run(digest(String(token))); }

  remove(uid) {
    this.store.sql('DELETE FROM sessions WHERE uid = ?').run(uid);
    this.store.sql('DELETE FROM accounts WHERE uid = ?').run(uid);
  }

  /** A device nobody has opened for a year has to sign in again. */
  tidy(now = Date.now()) {
    this.store.sql('DELETE FROM sessions WHERE seen < ?').run(now - 365 * 86400_000);
    this.fails.forEach((times, person) => { if (times.at(-1) < now - WINDOW) this.fails.delete(person); });
  }
}
