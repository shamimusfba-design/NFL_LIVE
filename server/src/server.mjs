/**
 * The web pages, sign-in, and the live connection of every open page.
 *
 * A page opens one WebSocket (/api/live) and sends JSON texts:
 *   {t:'hello', k, token}                  who is on this page; answer {t:'hello', k, uid, epoch}
 *   {n, op:'get'|'query'|'count'|'commit'}  one question; answer {n, ok} or {n, error:{code, message}}
 *   {t:'listen', l, q} / {t:'stop', l}      follow a query; answers {l, full:[…]}, then {l, up:[…], gone:[…]}, or {l, error}
 *   {t:'ping'}                             answer {t:'pong'}
 */
import { createServer as createHttp } from 'node:http';
import { createServer as createHttps } from 'node:https';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { gzip } from 'node:zlib';
import { promisify } from 'node:util';
import { WebSocketServer } from 'ws';
import { Accounts } from './accounts.mjs';
import { rulesFor } from './rules.mjs';
import { Refused, checkPath, matches, readQuery } from './store.mjs';

const zip = promisify(gzip);
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.zip': 'application/zip', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
};
const TEXT = new Set(['.html', '.js', '.css', '.json', '.webmanifest', '.svg']);
const MOST_LISTENERS = 500;

const codeOf = e => (e instanceof Refused ? { code: e.code, message: e.message } : null);

export function startServer({ store, web = null, port = 8080, host = '0.0.0.0', tls = null, log = console.log }) {
  const accounts = new Accounts(store);
  const pages = new Set();

  // ---- web pages ----
  const packed = new Map();
  async function givePage(req, res) {
    if (!web) { res.writeHead(404).end(); return; }
    let path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (path.includes('\0')) throw new URIError('bad path');
    const inside = normalize(join(web, path));
    let file = inside === normalize(web) || inside.startsWith(normalize(web + sep)) ? inside : null;
    let info = file && await stat(file).catch(() => null);
    if (info?.isDirectory()) { file = join(file, 'index.html'); info = await stat(file).catch(() => null); }
    if (!info) {
      // Every address of the app is the one page, but a program file of an older release that is gone must not come back as a page.
      if (extname(path) && extname(path) !== '.html') { res.writeHead(404).end(); return; }
      file = join(web, 'index.html');
      info = await stat(file);
    }
    const ext = extname(file), mark = `"${info.size}-${Math.trunc(info.mtimeMs)}"`;
    const fixed = /[\\/]assets[\\/]/.test(file);
    const headers = {
      'Content-Type': TYPES[ext] || 'application/octet-stream', ETag: mark, 'X-Content-Type-Options': 'nosniff',
      'Cache-Control': fixed ? 'public, max-age=31536000, immutable' : ext === '.html' || file.endsWith('sw.js') ? 'no-cache, no-store, must-revalidate' : 'no-cache'
    };
    if (req.headers['if-none-match'] === mark) { res.writeHead(304, headers).end(); return; }
    let body = await readFile(file);
    if (TEXT.has(ext) && /\bgzip\b/.test(req.headers['accept-encoding'] || '')) {
      if (packed.get(file)?.mark !== mark) packed.set(file, { mark, body: await zip(body) });
      body = packed.get(file).body;
      headers['Content-Encoding'] = 'gzip';
    }
    headers.Vary = 'Accept-Encoding';
    res.writeHead(200, { ...headers, 'Content-Length': body.length }).end(req.method === 'HEAD' ? undefined : body);
  }

  // ---- sign-in ----
  async function bodyOf(req) {
    const parts = [];
    let size = 0;
    for await (const part of req) {
      if ((size += part.length) > 10_000) throw new Refused('invalid-argument');
      parts.push(part);
    }
    try { return JSON.parse(Buffer.concat(parts).toString()) || {}; } catch { throw new Refused('invalid-argument'); }
  }
  const signing = {
    signin: b => accounts.signIn(b.email, b.password),
    signup: b => accounts.signUp(b.email, b.password),
    signout: b => { accounts.signOut(b.token); return {}; },
    delete: b => { const who = accounts.whoIs(b.token); if (who) { accounts.remove(who.uid); recheck(who.uid); } return {}; }
  };
  const giveJson = (res, status, value) => res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify(value));

  const answer = async (req, res) => {
    try {
      const path = req.url.split('?')[0];
      if (path === '/api/health') { store.sql('SELECT 1').get(); return giveJson(res, 200, { ok: true, pages: pages.size }); }
      if (path.startsWith('/api/auth/') && req.method === 'POST') {
        const act = path.slice('/api/auth/'.length);
        if (!Object.hasOwn(signing, act)) return giveJson(res, 404, {});
        return giveJson(res, 200, await signing[act](await bodyOf(req)));
      }
      if (path.startsWith('/api/')) return giveJson(res, 404, {});
      if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405).end(); return; }
      await givePage(req, res);
    } catch (e) {
      if (e instanceof URIError) return giveJson(res, 400, {});
      if (!codeOf(e)) log('Request failed:', e);
      if (!res.headersSent) giveJson(res, codeOf(e) ? 400 : 500, { error: codeOf(e) || { code: 'internal', message: 'The server had a problem.' } });
      else res.destroy();
    }
  };

  // ---- the live connection ----
  const read = (col, id) => store.get(col, id)?.data ?? null;
  const rulesOf = page => rulesFor(read, page.uid);
  const say = (page, message) => { if (page.ws.readyState === 1) page.ws.send(JSON.stringify(message)); };
  const sent = d => ({ id: d.id, data: d.data, rev: d.rev });
  const NO = { code: 'permission-denied', message: 'Missing or insufficient permissions.' };

  const mayFollow = (rules, q) => (q.id !== undefined ? rules.mayGet(q.col, q.id, read(q.col, q.id)) : rules.mayList(q));
  const resultOf = q => {
    if (q.id === undefined) return store.query(q);
    const d = store.get(q.col, q.id);
    return d ? [d] : [];
  };
  const fits = (q, id, data) => data !== null && (q.id !== undefined ? q.id === id : matches(q, data));

  /** Somebody's rights may have changed: what the page follows is asked about again. */
  function recheck(uid) {
    for (const page of pages) {
      if (page.uid !== uid) continue;
      const rules = rulesOf(page);
      for (const [l, q] of page.listening) {
        if (mayFollow(rules, q)) continue;
        page.listening.delete(l);
        say(page, { l, error: NO });
      }
    }
  }

  function tellAll(changes) {
    for (const page of pages) {
      for (const [l, q] of page.listening) {
        const mine = changes.filter(c => c.col === q.col && (fits(q, c.id, c.before) || fits(q, c.id, c.after)));
        if (mine.length === 0) continue;
        // With a limit, a change can bring in a record that was not among them before.
        if (q.limit) { say(page, { l, full: resultOf(q).map(sent) }); continue; }
        say(page, {
          l,
          up: mine.filter(c => fits(q, c.id, c.after)).map(c => sent({ id: c.id, data: c.after, rev: c.rev })),
          gone: mine.filter(c => !fits(q, c.id, c.after)).map(c => c.id)
        });
      }
    }
    const people = new Set();
    for (const c of changes) {
      if (c.col === 'auth_bindings') people.add(c.id);
      if (c.col === 'users') for (const page of pages) if (page.uid && read('auth_bindings', page.uid)?.employeeId === c.id) people.add(page.uid);
    }
    people.forEach(recheck);
  }

  const asks = {
    get: (page, m) => {
      checkPath(m.col, m.id);
      const d = store.get(m.col, m.id);
      if (!rulesOf(page).mayGet(m.col, m.id, d?.data ?? null)) throw new Refused(NO.code, NO.message);
      return { doc: d && sent(d) };
    },
    query: (page, m) => {
      const q = readQuery(m.q);
      if (!rulesOf(page).mayList(q)) throw new Refused(NO.code, NO.message);
      return { docs: store.query(q).map(sent) };
    },
    count: (page, m) => {
      const q = readQuery(m.q);
      if (!rulesOf(page).mayList(q)) throw new Refused(NO.code, NO.message);
      return { count: store.query(q).length };
    },
    commit: (page, m) => {
      const { id, writes, expected } = m;
      if (!Array.isArray(writes) || writes.length === 0 || writes.length > 500 || (expected !== undefined && !Array.isArray(expected))
        || (id !== undefined && (typeof id !== 'string' || id.length > 100)) || !writes.every(w => w && (w.op === 'set' || w.op === 'delete'))) {
        throw new Refused('invalid-argument', 'This cannot be saved.');
      }
      const rules = rulesOf(page);
      const changes = store.commit({ id, writes, expected }, rules.mayWrite);
      return { after: () => tellAll(changes) };
    }
  };

  function hear(page, m) {
    if (m.t === 'ping') return say(page, { t: 'pong' });
    if (m.t === 'hello') {
      const who = accounts.whoIs(m.token);
      page.uid = who?.uid ?? null;
      return say(page, { t: 'hello', k: m.k, uid: page.uid, epoch: store.epoch });
    }
    if (m.t === 'stop') { page.listening.delete(m.l); return; }
    if (m.t === 'listen') {
      try {
        if (page.listening.size >= MOST_LISTENERS) throw new Refused('resource-exhausted', 'Too much is followed at once.');
        let q;
        if (m.q?.id !== undefined) { checkPath(m.q.col, m.q.id); q = { col: m.q.col, id: m.q.id }; } else q = readQuery(m.q);
        if (!mayFollow(rulesOf(page), q)) throw new Refused(NO.code, NO.message);
        const full = resultOf(q).map(sent);
        page.listening.set(m.l, q);
        say(page, { l: m.l, full });
      } catch (e) {
        if (!codeOf(e)) log('Listener failed:', e);
        say(page, { l: m.l, error: codeOf(e) || { code: 'unavailable', message: 'The server had a problem.' } });
      }
      return;
    }
    if (m.n === undefined) return;
    try {
      if (!Object.hasOwn(asks, m.op)) throw new Refused('invalid-argument', 'Unknown question.');
      const { after, ...ok } = asks[m.op](page, m);
      say(page, { n: m.n, ok });
      after?.();
    } catch (e) {
      // A full disk, for example. 'unavailable' makes the page keep the entry and send it again.
      if (!codeOf(e)) log('Question failed:', m.op, e);
      say(page, { n: m.n, error: codeOf(e) || { code: 'unavailable', message: 'The server had a problem.' } });
    }
  }

  const http = tls ? createHttps(tls, answer) : createHttp(answer);
  const live = new WebSocketServer({ server: http, path: '/api/live', maxPayload: 8 * 1024 * 1024, perMessageDeflate: { threshold: 2048 } });
  live.on('connection', ws => {
    const page = { ws, uid: null, listening: new Map(), alive: true };
    pages.add(page);
    ws.on('pong', () => { page.alive = true; });
    ws.on('error', () => {});
    ws.on('close', () => pages.delete(page));
    ws.on('message', raw => {
      page.alive = true;
      let m;
      try { m = JSON.parse(raw.toString()); } catch { ws.close(1003); return; }
      if (m && typeof m === 'object') hear(page, m);
    });
  });
  const beat = setInterval(() => {
    for (const page of pages) {
      if (!page.alive) { page.ws.terminate(); continue; }
      page.alive = false;
      page.ws.ping();
    }
  }, 30_000);

  return new Promise((resolve, reject) => {
    http.once('error', reject);
    http.listen(port, host, () => {
      resolve({
        port: http.address().port,
        accounts,
        /** For the tools and tests: a change that did not come from a page. */
        tellAll,
        close: () => new Promise(done => {
          clearInterval(beat);
          pages.forEach(p => p.ws.terminate());
          live.close();
          http.close(() => done());
          http.closeAllConnections();
        })
      });
    });
  });
}
