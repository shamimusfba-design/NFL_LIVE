// Says in plain words what is wrong with the Firebase key in FIREBASE_SA. Never prints any part of the key.
import { createSign } from 'node:crypto';

const PROJECT = 'nfl-live-72213';
const NAME = 'FIREBASE_SERVICE_ACCOUNT_NFL_LIVE_72213';
const stop = why => { console.log(`::error::${NAME}: ${why}`); process.exit(1); };

const text = (process.env.FIREBASE_SA || '').trim();
if (!text) stop('the secret is missing. Add it under Settings > Secrets and variables > Actions.');

let key;
try { key = JSON.parse(text); } catch {
  if (!text.startsWith('{')) stop('this is not the JSON key file: it does not start with "{". Paste everything in the downloaded file.');
  if (!text.endsWith('}')) stop('the JSON key file is cut off: it does not end with "}". Paste everything in the downloaded file.');
  stop('the text starts and ends like the JSON key file, but something inside was changed. Copy the whole file again.');
}
if (key?.project_info || key?.apiKey) stop('this is the settings file of an app, not a service account key.');
if (key?.installed || key?.web) stop('this is an OAuth client file, not a service account key.');
if (key?.type !== 'service_account') stop('this JSON is not a service account key.');
if (key.project_id !== PROJECT) stop(`this key belongs to another Firebase project. It must be from ${PROJECT}.`);
if (!key.private_key || !key.client_email) stop('the private key or the account name is missing from the file.');

const part = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const now = Math.floor(Date.now() / 1000);
const body = `${part({ alg: 'RS256', typ: 'JWT' })}.${part({ iss: key.client_email, scope: 'https://www.googleapis.com/auth/cloud-platform', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 600 })}`;
let signature;
try { signature = createSign('RSA-SHA256').update(body).sign(key.private_key, 'base64url'); } catch { stop('the private key inside the file is damaged. Copy the whole file again.'); }

const answer = await fetch('https://oauth2.googleapis.com/token', {
  method: 'POST',
  body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${body}.${signature}` })
});
if (!answer.ok) stop(`Google refuses this key (${(await answer.json().catch(() => ({}))).error || answer.status}). It was probably deleted or switched off. Make a new one.`);
console.log('The key is complete and Google accepts it.');
