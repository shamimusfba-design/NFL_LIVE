/** Sets a password from the server itself, for the owner's e-mail or an Employee ID:  node tools/set-password.mjs <e-mail or ID> */
import { createInterface } from 'node:readline/promises';
import { Store } from '../src/store.mjs';
import { Accounts } from '../src/accounts.mjs';
import { readConfig } from '../src/config.mjs';

const who = process.argv[2];
if (!who) { console.error('Use: node tools/set-password.mjs <e-mail or Employee ID>'); process.exit(1); }
const store = new Store(readConfig().data);
const accounts = new Accounts(store);
// After a reset in the app a person has a newer account; the record says which one counts.
const uid = who.includes('@') ? null : store.get('users', who.trim())?.data.firebaseUid;
const email = who.includes('@') ? who : store.sql('SELECT email FROM accounts WHERE uid = ?').get(uid || '')?.email;
if (!email || !accounts.byEmail(email)) { console.error(`No account was found for ${who}.`); process.exit(1); }
const ask = createInterface({ input: process.stdin, output: process.stdout });
const password = (await ask.question(`New password for ${email}: `)).trim();
ask.close();
if (password.length < 6) { console.error('At least 6 characters.'); process.exit(1); }
await accounts.setPassword(email, password);
store.close();
console.log('The password is set. Every device of this person has to sign in again.');
