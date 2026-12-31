// What goes to the ERP: locked, without names of operators, and only what is missing. Run with Node 22.18 or newer: node --test scripts/erpFeed.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { heardFromCloud, isErpLink, lookForMissing, nameOf, sendToErp, setErpLink } from '../src/services/erpFeed.ts';

const key = Buffer.alloc(32, 7), url = `https://nfl-erp-default-rtdb.asia-southeast1.firebasedatabase.app/live/${'a'.repeat(64)}`;
const known = {}, sent = [];
globalThis.fetch = async (to, o) => {
  if (o?.method !== 'PATCH') return Response.json(known[decodeURIComponent(String(to)).split('/').pop().replace('.json', '')] ?? null);
  sent.push(JSON.parse(o.body)); return new Response(null, { status: 204 });
};
const open = async (v) => {
  const all = Buffer.from(v, 'base64'), k = await crypto.subtle.importKey('raw', key, 'AES-GCM', false, ['decrypt']);
  return JSON.parse(Buffer.from(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: all.subarray(0, 12) }, k, all.subarray(12))).toString());
};
const at = { lineId: 'A1', date: '2026-12-31', timestamp: 5 };

test('nothing goes out before the ERP gave its place, and to no other place', async () => {
  await sendToErp([{ collection: 'production_entries', id: 'P1', data: at }]);
  assert.equal(sent.length, 0);
  assert.equal(isErpLink({ url: url.replace('nfl-erp', 'other'), key: key.toString('base64') }), false);
});
test('an entry goes locked, by day, without the operators', async () => {
  setErpLink({ url, key: key.toString('base64') });
  await sendToErp([{ collection: 'quality_entries', id: 'QA_A1_x.1', data: { ...at, checkedGarments: 80, operatorName: 'Somebody', inline: { rounds: 2, defectiveOperators: ['Somebody'] } } }]);
  const name = 'quality_entries~QA_A1_x_1', body = sent.pop();
  assert.equal(nameOf({ collection: 'quality_entries', id: 'QA_A1_x.1' }), name);
  assert.equal(body[`t/2026-12-31/${name}`], 5);
  assert.equal(body[`e/${name}`].d, '2026-12-31');
  assert.deepEqual(await open(body[`e/${name}`].v), { collection: 'quality_entries', id: 'QA_A1_x.1', data: { ...at, checkedGarments: 80, inline: { rounds: 2 } } });
});
test('what another phone left out is sent, the rest is not sent again', async () => {
  known['production_entries~P1'] = 5; known['production_entries~P2'] = 4;
  heardFromCloud('production_entries', ['P1', 'P2', 'P3'].map((id) => ({ id, data: () => at })));
  await lookForMissing();
  assert.deepEqual(Object.keys(sent.pop()).filter((k) => k.startsWith('e/')).sort(), ['e/production_entries~P2', 'e/production_entries~P3']);
  assert.equal(sent.length, 0);
});
