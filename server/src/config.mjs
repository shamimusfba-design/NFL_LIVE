/** Settings from server/config.json (see config.example.json). Paths count from the server folder. */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export function readConfig(file = process.env.NFL_CONFIG || resolve(HERE, 'config.json')) {
  const given = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) : {};
  const c = { port: 8080, host: '0.0.0.0', data: 'data/nfl-live.db', web: '../web-dashboard-and-mobile/dist-own', backups: ['backups'], keepBackupsDays: 60, log: '', ...given };
  const at = p => resolve(HERE, p);
  return {
    ...c, data: at(c.data), web: at(c.web), backups: c.backups.map(at), log: c.log ? at(c.log) : '',
    tls: c.certificate && c.key ? { cert: readFileSync(at(c.certificate)), key: readFileSync(at(c.key)) } : null
  };
}
