/** One copy of the whole database a day, in every folder that is named. A copy is made beside its place first, so a broken one never counts. */
import { mkdirSync, readdirSync, renameSync, rmSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const NAME = /^nfl-live-(\d{4}-\d\d-\d\d)\.db$/;
const dhakaDay = now => new Date(now + 6 * 3600_000).toISOString().slice(0, 10);

export function backup(store, folder, name) {
  mkdirSync(folder, { recursive: true });
  const part = join(folder, `${name}.part`), file = join(folder, name);
  rmSync(part, { force: true });
  store.sql('VACUUM INTO ?').run(part);
  const copy = new DatabaseSync(part, { readOnly: true });
  try {
    const state = copy.prepare('PRAGMA quick_check').get();
    if (Object.values(state)[0] !== 'ok') throw new Error(`The copy is damaged: ${Object.values(state)[0]}`);
  } finally { copy.close(); }
  renameSync(part, file);
  return { file, size: statSync(file).size };
}

/** Makes today's copy where it is missing, and throws away those older than `keepDays`. */
export function dailyBackup(store, folders, { keepDays = 60, now = Date.now(), log = console.log } = {}) {
  const today = `nfl-live-${dhakaDay(now)}.db`, oldest = dhakaDay(now - keepDays * 86400_000);
  for (const folder of folders) {
    try {
      if (!existsSync(join(folder, today))) log('Backup:', backup(store, folder, today).file);
      for (const f of readdirSync(folder)) if (NAME.exec(f)?.[1] < oldest) rmSync(join(folder, f));
    } catch (e) { log(`BACKUP FAILED in ${folder}:`, e); }
  }
}
