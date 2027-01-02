/**
 * Fills this server's database from Firebase. Stop the server first.
 *
 *   node tools/import.mjs --records export/records.json --accounts export/accounts.json --hash export/hash.txt [--replace]
 *
 * records:  from tools/export-firebase.mjs
 * accounts: from  firebase auth:export accounts.json --format=json --project nfl-live-72213
 * hash:     Firebase Console > Authentication > Users > ⋮ > Password hash parameters, copied into a text file as it is
 * --replace empties the records first (after the trial). A backup of what was there is made before.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { Store, checkPath } from '../src/store.mjs';
import { Accounts } from '../src/accounts.mjs';
import { backup } from '../src/backup.mjs';
import { readConfig } from '../src/config.mjs';

export function readHash(text) {
  const of = name => text.match(new RegExp(`${name}"?\\s*[:=]\\s*"?([A-Za-z0-9+/=_-]+)`))?.[1];
  const p = { signerKey: of('base64_signer_key'), saltSeparator: of('base64_salt_separator'), rounds: Number(of('rounds')), memCost: Number(of('mem_cost')) };
  if (!p.signerKey || !p.saltSeparator || !p.rounds || !p.memCost) throw new Error('The file with the password hash parameters is not complete.');
  return p;
}

export function importAll(store, { records, accounts, hash, replace = false }) {
  const people = new Accounts(store);
  const out = { records: {}, accounts: 0, withoutPassword: [] };
  store.inOneGo(() => {
    if (replace) store.db.exec('DELETE FROM docs; DELETE FROM done');
    if (records) {
      for (const [col, docs] of Object.entries(records)) {
        for (const [id, data] of Object.entries(docs)) {
          checkPath(col, id);
          store.sql('INSERT INTO docs (col, id, data, rev) VALUES (?, ?, ?, ?) ON CONFLICT (col, id) DO UPDATE SET data = excluded.data, rev = excluded.rev')
            .run(col, id, JSON.stringify(data), ++store.rev);
        }
        out.records[col] = [Object.keys(docs).length, Number(store.sql('SELECT COUNT(*) AS n FROM docs WHERE col = ?').get(col).n)];
      }
    }
    if (hash) people.setFirebaseParameters(hash);
    for (const a of accounts || []) {
      if (!a.email) continue;
      people.importFirebase(a);
      out.accounts++;
      if (!a.passwordHash) out.withoutPassword.push(a.email);
    }
    store.newEpoch();
  });
  return out;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values: o } = parseArgs({ options: { records: { type: 'string' }, accounts: { type: 'string' }, hash: { type: 'string' }, replace: { type: 'boolean' } } });
  if (!o.records && !o.accounts) { console.error('Nothing to import. See the top of this file.'); process.exit(1); }
  const config = readConfig();
  const running = await fetch(`http${config.tls ? 's' : ''}://127.0.0.1:${config.port}/api/health`).then(() => true, e => e.cause?.code !== 'ECONNREFUSED');
  if (running) { console.error(`The server is running on port ${config.port}. Stop it first.`); process.exit(1); }
  const json = f => JSON.parse(readFileSync(f, 'utf8').replace(/^\uFEFF/, ''));
  const had = existsSync(config.data);
  const store = new Store(config.data);
  if (had) console.log('Backup:', backup(store, config.backups[0] || join(dirname(config.data), 'backups'), `before-import-${Date.now()}.db`).file);
  const done = importAll(store, {
    records: o.records && json(o.records).records, accounts: o.accounts && json(o.accounts).users, hash: o.hash && readHash(readFileSync(o.hash, 'utf8')), replace: o.replace
  });
  store.close();
  let wrong = false;
  for (const [col, [inFile, here]] of Object.entries(done.records)) {
    const ok = o.replace || !had ? inFile === here : here >= inFile;
    wrong ||= !ok;
    console.log(`${ok ? 'ok   ' : 'WRONG'} ${col}: ${inFile} in the file, ${here} here`);
  }
  console.log(`Accounts: ${done.accounts}`);
  if (done.withoutPassword.length) console.log(`Without a password (use tools/set-password.mjs): ${done.withoutPassword.join(', ')}`);
  if (wrong) process.exit(1);
}
