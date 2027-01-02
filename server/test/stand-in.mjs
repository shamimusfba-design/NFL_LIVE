/**
 * Lets firestore.test.js, written for the Firestore rules, run unchanged against this server: the packages it asks for are
 * answered with the app's own stand-ins (web-dashboard-and-mobile/src/ownServer) and a test environment on a real connection.
 */
import { createRequire, registerHooks } from 'node:module';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const OWN = resolve(import.meta.dirname, '../../web-dashboard-and-mobile/src/ownServer');
export const own = name => import(pathToFileURL(resolve(OWN, `${name}.ts`)).href);

// The stand-ins name each other without '.ts', as vite wants it.
registerHooks({
  resolve(what, context, next) {
    if (/^\.\/(link|app|auth|firestore)$/.test(what) && context.parentURL?.includes('/ownServer/')) return next(`${what}.ts`, context);
    return next(what, context);
  }
});

export const firestore = await own('firestore');
export const { Link, ServerError } = await own('link');
const { Store } = await import('../src/store.mjs');
const { startServer } = await import('../src/server.mjs');

export async function testServer(options = {}) {
  const store = new Store(options.file || ':memory:');
  const server = await startServer({ store, port: options.port || 0, host: '127.0.0.1', web: options.web || null, log: options.log || (() => {}) });
  return { store, server, address: `http://127.0.0.1:${server.port}` };
}

/** A page signed in as `uid`, without a password. */
export function pageOf(server, uid) {
  const link = new Link();
  if (uid) {
    const token = `test-${uid}-${Math.random()}`;
    const { accounts } = server.server;
    const db = server.store;
    db.sql("INSERT OR IGNORE INTO accounts (uid, email, hash, salt, kind, created) VALUES (?, ?, '', '', 'scrypt', 0)").run(uid, `${uid.toLowerCase()}@test`);
    const real = accounts.whoIs.bind(accounts);
    accounts.whoIs = t => (t === token ? { uid, email: '' } : real(t));
    link.signedInAs({ token, uid });
  }
  return { db: new firestore.Firestore(link), link };
}

const packages = {
  'firebase/firestore': firestore,
  '@firebase/rules-unit-testing': {
    async initializeTestEnvironment() {
      const s = await testServer();
      globalThis.NFL_SERVER = s.address;
      const pages = [];
      const page = uid => { const p = pageOf(s, uid); pages.push(p.link); return { firestore: () => p.db }; };
      return {
        authenticatedContext: uid => page(uid),
        unauthenticatedContext: () => page(null),
        /** Straight into the database, as Firestore's test environment does it. */
        withSecurityRulesDisabled: act => act({
          firestore: () => new firestore.Firestore({ save: async writes => void s.store.commit({ writes: JSON.parse(JSON.stringify(writes)) }, () => true), ask: async m => ({ doc: s.store.get(m.col, m.id) }) })
        }),
        clearFirestore: async () => void s.store.db.exec('DELETE FROM docs; DELETE FROM done'),
        cleanup: async () => { pages.forEach(l => l.close()); await s.server.close(); s.store.close(); }
      };
    },
    assertSucceeds: p => p,
    assertFails: async p => {
      let answer;
      try { answer = await p; } catch (e) {
        if (e.code === 'permission-denied') return e;
        throw new Error(`Refused for another reason: ${e.code} ${e.message}`);
      }
      throw new Error(`Expected a refusal, got ${JSON.stringify(answer)}`);
    }
  }
};
const Module = createRequire(import.meta.url)('node:module');
const load = Module._load;
Module._load = function (what, ...rest) { return Object.hasOwn(packages, what) ? packages[what] : load.call(this, what, ...rest); };
