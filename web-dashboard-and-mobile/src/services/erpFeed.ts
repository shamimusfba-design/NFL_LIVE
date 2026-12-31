/**
 * Every saved entry goes to the ERP (nfl-erp.web.app) at once, as a small record in the ERP's own Firebase database. The ERP reads it there and not
 * in this database, whose free readings the whole factory shares. Only locked text is stored: the place and the key come from the ERP itself when an
 * Admin opens NFL LIVE inside it (erpFrame.ts), and reach every phone through app_settings/line_master.
 * Nothing here may ever hold up or break an entry: whatever goes wrong is only a notice.
 */
export interface ErpLink { url: string; key: string }
export type FedCollection = 'production_entries' | 'quality_entries' | 'daily_setups' | 'factory_alerts';
export interface FedRecord { collection: FedCollection; id: string; data: Record<string, any> }

const FED: string[] = ['production_entries', 'quality_entries', 'daily_setups', 'factory_alerts'];
const PLACE = /^https:\/\/nfl-erp-default-rtdb\.asia-southeast1\.firebasedatabase\.app\/live\/[0-9a-f]{64}$/;
const TEST_PLACE = /^http:\/\/(127\.0\.0\.1|localhost):\d+\/live\/[0-9a-f]{64}$/;

/** What the ERP works with (apps/api/src/nfl-live/live.rules.ts there). Names of operators, for example, stay here. */
const SENT = new Set([
  'lineId', 'floor', 'date', 'hourSlot', 'jobNo', 'styleNo', 'color', 'outputQty', 'outputPcs', 'reportedBy', 'modifiedBy', 'remarks', 'isDeleted', 'isDemo',
  'entryType', 'checkedGarments', 'checkedPcs', 'defectiveGarments', 'totalDefects', 'defects', 'auditResult', 'lotQty', 'lotSize', 'inline',
  'jobs', 'smv', 'totalShiftHours', 'targetEfficiencyPct', 'targetHourlyPcs', 'targetDailyPcs', 'dailyTargetPcs', 'operatorsCount', 'helpersCount', 'finishingStaffCount',
  'startTimeMillis', 'endTimeMillis', 'category', 'affectedManpower', 'machineNumber', 'machineRef', 'description', 'reportedCause', 'resolutionNote',
  'timestamp', 'snapshotTimestamp'
]);
export function sentPart(data: Record<string, any>): Record<string, any> {
  const { defectiveOperators: _, ...inline } = data.inline || {};
  return Object.fromEntries(Object.entries({ ...data, ...(data.inline ? { inline } : {}) })
    .filter(([k, v]) => SENT.has(k) && v !== undefined && v !== null && v !== '')
    .map(([k, v]) => [k, typeof v === 'string' ? v.slice(0, 300) : v]));
}

/** The day the record belongs to, in Bangladesh. */
export function dayOf(r: FedRecord): string | null {
  const start = Number(r.data.startTimeMillis);
  const day = r.collection === 'factory_alerts'
    ? (start > 0 ? new Date(start + 6 * 3600 * 1000).toISOString().slice(0, 10) : '')
    : String(r.data.date || r.id.match(/20\d\d-\d\d-\d\d/)?.[0] || '');
  return /^20\d\d-\d\d-\d\d$/.test(day) ? day : null;
}
/** A later state of the same record has a higher number. A stoppage has no time of its last change, but it gets an end. */
export const markOf = (r: FedRecord): number =>
  Number(r.collection === 'daily_setups' ? r.data.snapshotTimestamp : r.collection === 'factory_alerts' ? (Number(r.data.startTimeMillis) || 0) + (Number(r.data.endTimeMillis) || 0) : r.data.timestamp) || 0;
/** The database allows no . # $ [ ] / in a name. */
export const nameOf = (r: Pick<FedRecord, 'collection' | 'id'>) => `${r.collection}~${r.id.replace(/[.#$[\]/\u0000-\u001f\u007f]/g, '_')}`;

const b64 = (b: Uint8Array) => { let s = ''; b.forEach(x => { s += String.fromCharCode(x); }); return btoa(s); };
async function seal(key: CryptoKey, value: unknown): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const body = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(value))));
  const all = new Uint8Array(12 + body.length);
  all.set(iv);
  all.set(body, 12);
  return b64(all);
}

let link: ErpLink | null = null;
let openKey: Promise<CryptoKey> | null = null;

export function isErpLink(v: any): v is ErpLink {
  return !!v && typeof v.url === 'string' && typeof v.key === 'string' && /^[A-Za-z0-9+/]{43}=$/.test(v.key)
    && (PLACE.test(v.url) || (!!(import.meta as any).env?.DEV && TEST_PLACE.test(v.url)));
}
export const erpLink = () => link;
export function setErpLink(v: unknown): void {
  if (!isErpLink(v) || (link && link.url === v.url && link.key === v.key)) return;
  link = { url: v.url, key: v.key };
  openKey = crypto.subtle.importKey('raw', Uint8Array.from(atob(v.key), c => c.charCodeAt(0)), 'AES-GCM', false, ['encrypt']);
}

const AT_ONCE = 200;
async function put(records: FedRecord[]): Promise<void> {
  if (!link || !openKey) return;
  const to = link.url;
  const key = await openKey;
  for (let i = 0; i < records.length; i += AT_ONCE) {
    const body: Record<string, unknown> = {};
    await Promise.all(records.slice(i, i + AT_ONCE).map(async r => {
      const day = dayOf(r);
      if (!day) return;
      const name = nameOf(r);
      body[`e/${name}`] = { d: day, s: { '.sv': 'timestamp' }, v: await seal(key, { collection: r.collection, id: r.id, data: sentPart(r.data) }) };
      body[`t/${day}/${name}`] = markOf(r);
    }));
    if (Object.keys(body).length === 0) continue;
    const answer = await fetch(`${to}.json?print=silent`, { method: 'PATCH', body: JSON.stringify({ ...body, m: { '.sv': 'timestamp' } }), keepalive: records.length < 5 });
    if (!answer.ok) throw new Error(`The ERP database answered ${answer.status}`);
  }
}

let queue: Promise<void> = Promise.resolve();
const wait = (ms: number) => new Promise<void>(done => setTimeout(done, ms));
/** One after the other, so that the last save of an entry is also the last to arrive. */
export function sendToErp(records: FedRecord[]): Promise<void> {
  if (!link || records.length === 0) return Promise.resolve();
  queue = queue.then(async () => {
    for (let go = 0; ; go++) {
      try { return await put(records); } catch (e) {
        if (go === 2) { console.warn('The ERP did not get this entry yet; another device sends it:', e); return; }
        await wait(5000 * (go + 1));
      }
    }
  });
  return queue;
}

/**
 * Records that this device hears of from the cloud. Most were sent by the phone that saved them. Those of the old Android app, or of a phone that lost
 * its connection in between, were not, so after a while a listening device looks and sends what is missing. The time is by chance: one device is first,
 * and the others find it done.
 */
const heard = new Map<string, FedRecord>();
let looking: ReturnType<typeof setTimeout> | null = null;
export function heardFromCloud(collection: string, docs: Array<{ id: string; data: () => any }>): void {
  if (!link || !FED.includes(collection)) return;
  docs.forEach(d => { const r = { collection: collection as FedCollection, id: d.id, data: d.data() }; heard.set(nameOf(r), r); });
  if (heard.size > 0 && !looking) looking = setTimeout(() => { looking = null; void lookForMissing(); }, 20_000 + Math.random() * 40_000);
}
/** Above this many of one day, the list of the day costs less than asking one by one. */
const ONE_BY_ONE = 60;
export async function lookForMissing(): Promise<void> {
  const days = new Map<string, FedRecord[]>();
  heard.forEach(r => { const day = dayOf(r); if (day) days.set(day, [...(days.get(day) || []), r]); });
  heard.clear();
  if (!link) return;
  const there = `${link.url}/t`;
  const read = async (path: string) => { const a = await fetch(`${there}/${path}.json`); if (!a.ok) throw new Error(String(a.status)); return a.json(); };
  for (const [day, list] of days) {
    try {
      const all: Record<string, number> | null = list.length > ONE_BY_ONE ? (await read(day)) || {} : null;
      const missing: FedRecord[] = [];
      for (const r of list) {
        const known = all ? all[nameOf(r)] : await read(`${day}/${encodeURIComponent(nameOf(r))}`);
        if (typeof known !== 'number' || known < markOf(r)) missing.push(r);
      }
      await sendToErp(missing);
    } catch (e) {
      console.warn('The ERP database could not be asked:', e);
    }
  }
}
