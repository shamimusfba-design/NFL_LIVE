/**
 * Copies all records out of Firestore into one file. It only reads. One run reads the whole database once (about 1,000 of the 50,000 free reading
 * units of the day when it was measured at 3.5 MB), so run it when needed and not again and again.
 *
 *   GOOGLE_TOKEN=<access token of an owner> node tools/export-firebase.mjs export/records.json
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const PROJECT = process.env.FIREBASE_PROJECT || 'nfl-live-72213';
const DATABASE = process.env.FIREBASE_DATABASE || 'ai-studio-android-nfllivea-664f462a-fb9e-483d-9567-6ac2c98cf7a4';
const HOST = process.env.FIRESTORE_EMULATOR_HOST ? `http://${process.env.FIRESTORE_EMULATOR_HOST}` : 'https://firestore.googleapis.com';
export const COLLECTIONS = ['users', 'auth_bindings', 'production_entries', 'quality_entries', 'factory_alerts', 'daily_setups', 'monthly_targets', 'weekly_quality',
  'floor_manpower', 'alert_comments', 'operator_list', 'app_settings', 'registration_requests', 'device_approval_requests', 'admin_notifications'];

const [file] = process.argv.slice(2);
const token = process.env.GOOGLE_TOKEN;
if (!file || !token) { console.error('Use: GOOGLE_TOKEN=… node tools/export-firebase.mjs <file>'); process.exit(1); }

const notes = {};
const note = what => { notes[what] = (notes[what] || 0) + 1; };
function plain(v) {
  const [kind, x] = Object.entries(v)[0];
  switch (kind) {
    case 'nullValue': return null;
    case 'booleanValue': case 'stringValue': return x;
    case 'integerValue': case 'doubleValue': { const n = Number(x); if (Number.isFinite(n)) return n; note(`${x} became empty`); return null; }
    case 'arrayValue': return (x.values || []).map(plain);
    case 'mapValue': return fields(x.fields);
    case 'timestampValue': note('time became milliseconds'); return Date.parse(x);
    default: note(`${kind} became text`); return typeof x === 'string' ? x : JSON.stringify(x);
  }
}
const fields = f => Object.fromEntries(Object.entries(f || {}).map(([k, v]) => [k, plain(v)]));

const root = `${HOST}/v1/projects/${PROJECT}/databases/${encodeURIComponent(DATABASE)}/documents`;
async function post(path, body) {
  const res = await fetch(`${root}${path}`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const text = await res.text();
  if (!res.ok) throw new Error(`Firestore answered ${res.status}: ${text.slice(0, 500)}`);
  return JSON.parse(text);
}

const records = {};
for (const name of COLLECTIONS) {
  // One question for a whole collection: page by page, this database would read the collection again for every page.
  const answer = await post(':runQuery', { structuredQuery: { from: [{ collectionId: name }] } });
  const broken = answer.find(a => a.error);
  if (broken) throw new Error(`${name}: ${JSON.stringify(broken.error)}`);
  records[name] = Object.fromEntries(answer.filter(a => a.document).map(a => [decodeURIComponent(a.document.name.split('/').pop()), fields(a.document.fields)]));
  console.log(`${name}: ${Object.keys(records[name]).length}`);
}
try {
  const { collectionIds = [] } = await post(':listCollectionIds', { pageSize: 100 });
  const others = collectionIds.filter(c => !COLLECTIONS.includes(c));
  if (others.length) console.log(`Not copied, because the app does not use them: ${others.join(', ')}`);
} catch (e) { console.log('The list of other collections could not be read:', e.message); }
for (const [what, times] of Object.entries(notes)) console.log(`${what}: ${times} times`);
mkdirSync(dirname(file), { recursive: true });
writeFileSync(file, JSON.stringify({ exportedAt: new Date().toISOString(), records }), { mode: 0o600 });
console.log(`Written: ${file}`);
