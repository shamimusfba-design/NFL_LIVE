import { appendFileSync, mkdirSync, renameSync, statSync } from 'node:fs';
import { dirname } from 'node:path';
import { format } from 'node:util';
import { Store } from './store.mjs';
import { startServer } from './server.mjs';
import { dailyBackup } from './backup.mjs';
import { readConfig } from './config.mjs';

const config = readConfig();
if (config.log) mkdirSync(dirname(config.log), { recursive: true });
/** On the screen, and in the file named under "log": a program started by Windows has no screen. Past 10 MB a new file begins and the last one stays. */
const log = (...what) => {
  const line = `${new Date().toISOString()} ${format(...what)}`;
  console.log(line);
  if (!config.log) return;
  try {
    if ((statSync(config.log, { throwIfNoEntry: false })?.size ?? 0) > 10_000_000) renameSync(config.log, `${config.log}.old`);
    appendFileSync(config.log, `${line}\n`);
  } catch { /* A full disk must not stop the server. */ }
};
const broken = what => e => { log(what, e); process.exit(1); };
process.on('uncaughtException', broken('Stopped by an error:'));
process.on('unhandledRejection', broken('Stopped by an error:'));
const store = new Store(config.data);
const server = await startServer({ store, web: config.web, port: config.port, host: config.host, tls: config.tls, log });
log(`NFL LIVE is running on port ${server.port}. Data: ${config.data}`);

const daily = () => {
  dailyBackup(store, config.backups, { keepDays: config.keepBackupsDays, log });
  store.tidy();
  server.accounts.tidy();
};
daily();
setInterval(daily, 3600_000);

const stop = async () => { await server.close(); store.close(); process.exit(0); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
