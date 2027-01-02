/** What the app counts on: entries typed without a connection, changes on every open page at once, sign-in, import and backup. */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { firestore as f, own, pageOf, testServer } from './stand-in.mjs';
import { Store } from '../src/store.mjs';
import { dailyBackup } from '../src/backup.mjs';
import { importAll, readHash } from '../tools/import.mjs';

const dir = mkdtempSync(join(tmpdir(), 'nfl-'));
const closing = [];
after(async () => { for (const c of closing.reverse()) await c(); rmSync(dir, { recursive: true, force: true }); });
const until = async (ask, what, ms = 8000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise(r => setTimeout(r, 20))) { const v = ask(); if (v) return v; }
  assert.fail(`Did not happen: ${what}`);
};
const today = new Date(Date.now() + 6 * 3600_000).toISOString().slice(0, 10);
const person = (s, id, uid, role, floor = 'All Floor') => s.store.commit({ writes: [
  { op: 'set', col: 'auth_bindings', id: uid, data: { employeeId: id, firebaseUid: uid } },
  { op: 'set', col: 'users', id, data: { employeeId: id, name: id, role, assignedFloor: floor, accountStatus: 'APPROVED', firebaseUid: uid } }
] }, () => true);
const entry = (qty, more = {}) => ({ lineId: 'K1', floor: 'Sew 2', date: today, hourSlot: '08:00 - 09:00', outputQty: qty, timestamp: Date.now(), ...more });
async function open(options) {
  const s = await testServer(options);
  globalThis.NFL_SERVER = s.address;
  person(s, '1', 'boss', 'ADMIN'); person(s, '2', 'rep', 'PRODUCTION_REPORTER', 'Sew 2');
  closing.push(async () => { await s.server.close(); s.store.close(); });
  const page = uid => { const p = pageOf(s, uid); closing.push(() => p.link.close()); return p; };
  return { s, page };
}

test('an entry is on another open page at once, and a deleted one is gone', async () => {
  const { page } = await open();
  const rep = page('rep').db, tv = page('boss').db, seen = [];
  f.onSnapshot(f.query(f.collection(tv, 'production_entries'), f.where('lineId', '==', 'K1'), f.where('date', '>=', today), f.orderBy('date')), { includeMetadataChanges: true }, x => seen.push(x));
  await until(() => seen.length === 1, 'first answer');
  assert.equal(seen[0].empty, true);
  await f.setDoc(f.doc(rep, 'production_entries', 'P1'), entry(50, { note: { a: 1, b: [1] } }), { merge: true });
  await until(() => seen.length === 2, 'new entry');
  assert.deepEqual(seen[1].docChanges().map(c => [c.type, c.doc.id, c.doc.data().outputQty]), [['added', 'P1', 50]]);
  await f.setDoc(f.doc(rep, 'production_entries', 'P1'), { outputQty: 60, note: { b: [] } }, { merge: true });
  await until(() => seen.length === 3, 'correction');
  assert.deepEqual([seen[2].docChanges()[0].type, seen[2].docs[0].data().outputQty, seen[2].docs[0].data().note], ['modified', 60, { a: 1, b: [] }]);
  await f.setDoc(f.doc(rep, 'production_entries', 'OTHER'), entry(5, { lineId: 'K2' }), { merge: true });
  await f.deleteDoc(f.doc(tv, 'production_entries', 'P1'));
  await until(() => seen.length === 4, 'deleted');
  assert.deepEqual([seen[3].docChanges()[0].type, seen[3].size], ['removed', 0]);
});

test('an entry typed while the server is away is kept, sent once when it is back, and the page says so meanwhile', async () => {
  const file = join(dir, 'away.db');
  const first = await open({ file });
  const port = first.s.server.port;
  const rep = first.page('rep'), states = [];
  f.onSnapshot(f.query(f.collection(rep.db, 'production_entries'), f.where('date', '==', today)), { includeMetadataChanges: true }, x => states.push([x.metadata.fromCache, x.size]));
  await until(() => states.length === 1, 'first answer');
  await first.s.server.close();
  await until(() => states.length === 2, 'the loss is told');
  let saved = false;
  const saving = f.setDoc(f.doc(rep.db, 'production_entries', 'P1'), entry(70)).then(() => { saved = true; });
  await new Promise(r => setTimeout(r, 300));
  assert.equal(saved, false);
  const { startServer } = await import('../src/server.mjs');
  const again = await startServer({ store: first.s.store, port, host: '127.0.0.1', log: () => {} });
  closing.push(() => again.close());
  const db = first.s.store;
  again.accounts.whoIs = () => ({ uid: 'rep', email: '' });
  await saving;
  await until(() => states.at(-1)[0] === false && states.at(-1)[1] === 1, 'the list is fresh again');
  assert.deepEqual(states.map(x => x.join()), ['false,0', 'true,0', ...states.slice(2).map(x => x.join())]);
  assert.equal(db.get('production_entries', 'P1').data.outputQty, 70);
});

test('the same commit sent twice is saved once', () => {
  const store = new Store(':memory:');
  const writes = [{ op: 'set', col: 'production_entries', id: 'P', data: { outputQty: 1 } }];
  assert.equal(store.commit({ id: 'x', writes }, () => true).length, 1);
  store.commit({ id: 'y', writes: [{ ...writes[0], data: { outputQty: 2 } }] }, () => true);
  assert.equal(store.commit({ id: 'x', writes }, () => true).length, 0);
  assert.equal(store.get('production_entries', 'P').data.outputQty, 2);
});

test('a blocked person loses the open lists at once, and a refused entry is told', async () => {
  const { s, page } = await open();
  const rep = page('rep').db, boss = page('boss').db;
  let answers = 0, refused = null;
  f.onSnapshot(f.query(f.collection(rep, 'production_entries'), f.where('date', '==', today)), () => answers++, e => { refused = e.code; });
  await until(() => answers, 'first answer');
  await assert.rejects(f.setDoc(f.doc(rep, 'production_entries', 'P9'), entry(5, { floor: 'Sew 1' })), { code: 'permission-denied' });
  await f.setDoc(f.doc(boss, 'users', '2'), { accountStatus: 'SUSPENDED' }, { merge: true });
  await until(() => refused, 'closed');
  assert.equal(refused, 'permission-denied');
  await assert.rejects(f.getDocsFromServer(f.query(f.collection(rep, 'production_entries'), f.where('date', '==', today))), { code: 'permission-denied' });
  // All or nothing
  const batch = f.writeBatch(boss);
  batch.set(f.doc(boss, 'app_settings', 'demo'), { enabled: true }).set(f.doc(boss, 'app_settings', 'nonsense'), { x: 1 });
  await assert.rejects(batch.commit(), { code: 'permission-denied' });
  assert.equal(s.store.get('app_settings', 'demo'), null);
});

test('questions: types, missing fields, order, limit, count', async () => {
  const { s, page } = await open();
  const db = page('boss').db;
  const put = (id, data) => s.store.commit({ writes: [{ op: 'set', col: 'factory_alerts', id, data }] }, () => true);
  put('a', { n: 5, startTimeMillis: 3 }); put('b', { n: '5', startTimeMillis: 2 }); put('c', { startTimeMillis: 1 }); put('d', { n: 7, startTimeMillis: null, ok: true }); put('e', { n: 6, ok: 1 });
  const ids = async (...parts) => (await f.getDocs(f.query(f.collection(db, 'factory_alerts'), ...parts))).docs.map(d => d.id);
  assert.deepEqual(await ids(f.where('n', '>=', 5)), ['a', 'e', 'd']);
  assert.deepEqual(await ids(f.where('n', '==', '5')), ['b']);
  assert.deepEqual(await ids(f.where('ok', '==', true)), ['d']);
  assert.deepEqual(await ids(f.where('startTimeMillis', '>', 0), f.orderBy('startTimeMillis', 'desc'), f.limit(2)), ['a', 'b']);
  assert.deepEqual(await ids(f.where('n', 'in', [7, '5'])), ['b', 'd']);
  assert.equal((await f.getCountFromServer(f.query(f.collection(db, 'factory_alerts'), f.where('n', '>', 5)))).data().count, 2);
  // A followed list with a limit takes in the next one
  const seen = [];
  f.onSnapshot(f.query(f.collection(db, 'factory_alerts'), f.orderBy('startTimeMillis', 'desc'), f.limit(2)), x => seen.push(x.docs.map(d => d.id).join()));
  await until(() => seen.length, 'list');
  await f.deleteDoc(f.doc(db, 'factory_alerts', 'a'));
  await until(() => seen.at(-1) === 'b,c', 'the next one');
});

test('two people change the operator list at the same moment: both changes stay', async () => {
  const { s, page } = await open();
  const add = (db, name) => f.runTransaction(db, async t => {
    const ref = f.doc(db, 'operator_list', 'all'), now = await t.get(ref);
    t.set(ref, { people: `${now.data()?.people || ''}${name};` });
  });
  await Promise.all([add(page('boss').db, 'A'), add(page('boss').db, 'B'), add(page('boss').db, 'C')]);
  assert.deepEqual(s.store.get('operator_list', 'all').data.people.split(';').sort().join(''), 'ABC');
});

test('sign-in: new account, wrong password, Firebase password, sign-out', async () => {
  const { s, page } = await open();
  const { initializeApp } = await own('app'), a = await own('auth');
  const auth = a.initializeAuth(initializeApp({}, 'test'), { persistence: a.inMemoryPersistence });
  closing.push(() => auth.app.link.close());
  const made = await a.createUserWithEmailAndPassword(auth, '77@staff.nfl-live.app', 'secret1');
  assert.equal(auth.currentUser.uid, made.user.uid);
  await assert.rejects(a.createUserWithEmailAndPassword(auth, '77@staff.nfl-live.app', 'secret1'), { code: 'auth/email-already-in-use' });
  await assert.rejects(a.createUserWithEmailAndPassword(auth, 'stranger@example.com', 'secret1'), { code: 'auth/operation-not-allowed' });
  await assert.rejects(a.signInWithEmailAndPassword(auth, '77@staff.nfl-live.app', 'secret2'), { code: 'auth/invalid-credential' });
  // A new person registers and can read the own record only
  const db = f.getFirestore(auth.app);
  await f.setDoc(f.doc(db, 'users', '77'), { employeeId: '77', name: 'New', role: 'SUPERVISOR', assignedFloor: 'Sew 2', accountStatus: 'PENDING_APPROVAL', firebaseUid: made.user.uid });
  assert.equal((await f.getDoc(f.doc(db, 'users', '77'))).data().name, 'New');
  await assert.rejects(f.getDoc(f.doc(db, 'users', '1')), { code: 'permission-denied' });
  await a.signOut(auth);
  await assert.rejects(f.getDoc(f.doc(db, 'users', '77')), { code: 'permission-denied' });

  // The example of github.com/firebase/scrypt
  const hash = readHash(`hash_config {\n  algorithm: SCRYPT,\n  base64_signer_key: jxspr8Ki0RYycVU8zykbdLGjFQ3McFUH0uiiTvC8pVMXAn210wjLNmdZJzxUECKbm0QsEmYUSDzZvpjeJ9WmXA==,\n  base64_salt_separator: Bw==,\n  rounds: 8,\n  mem_cost: 14,\n}`);
  importAll(s.store, { hash, accounts: [{ localId: 'kYi4', email: '88@staff.nfl-live.app', passwordHash: 'lSrfV15cpx95/sZS2W9c9Kp6i/LVgQNDNC/qzrCnh1SAyZvqmZqAjTdn3aoItz+VHjoZilo78198JAdRuid5lQ==', salt: '42xEC+ixf3L2lw==' }] });
  await assert.rejects(a.signInWithEmailAndPassword(auth, '88@staff.nfl-live.app', 'user2password'), { code: 'auth/invalid-credential' });
  assert.equal((await a.signInWithEmailAndPassword(auth, '88@staff.nfl-live.app', 'user1password')).user.uid, 'kYi4');
  assert.equal(s.server.accounts.byEmail('88@staff.nfl-live.app').kind, 'scrypt');
  assert.equal((await a.signInWithEmailAndPassword(auth, '88@staff.nfl-live.app', 'user1password')).user.uid, 'kYi4');
  // Guessing comes to an end
  let last;
  for (let i = 0; i < 65 && last !== 'auth/too-many-requests'; i++) last = await s.server.accounts.signIn(`99.v${i % 6 + 1}@staff.nfl-live.app`, 'guess12').catch(e => e.code);
  assert.equal(last, 'auth/too-many-requests');
  assert.ok(page);
});

test('a backup a day, old ones go, and it can be opened', () => {
  const file = join(dir, 'b.db'), folder = join(dir, 'backups'), store = new Store(file);
  store.commit({ writes: [{ op: 'set', col: 'users', id: '1', data: { name: 'x' } }] }, () => true);
  const day = 86400_000, now = Date.now(), log = (...m) => { if (String(m[0]).includes('FAILED')) throw m[1]; };
  dailyBackup(store, [folder], { now: now - 5 * day, log });
  dailyBackup(store, [folder], { now, keepDays: 3, log });
  dailyBackup(store, [folder], { now, keepDays: 3, log });
  const kept = readdirSync(folder);
  assert.equal(kept.length, 1);
  const copy = new Store(join(folder, kept[0]));
  assert.equal(copy.get('users', '1').data.name, 'x');
  copy.close(); store.close();
});
