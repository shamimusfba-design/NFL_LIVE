import { Store } from './store.mjs';
import { startServer } from './server.mjs';
import { dailyBackup } from './backup.mjs';
import { readConfig } from './config.mjs';

const log = (...what) => console.log(new Date().toISOString(), ...what);
const config = readConfig();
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
