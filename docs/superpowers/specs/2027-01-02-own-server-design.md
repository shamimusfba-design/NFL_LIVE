# NFL LIVE on the company's own server

**Why.** The free Firebase database has a daily limit that stopped the factory's entries on several days, and no money can be spent on it.
The owner decided on 2 January 2027: web pages, data and sign-in all move to the company's own server.

**Goals.** Same screens, same rules for who may do what, same IDs and passwords, same record names. No daily limit. A backup every day.
A phone that loses its connection keeps the entry and sends it later, as today.

**Not in this step.** Changing any screen, the stopped Android app, or the ERP. Nothing in Firebase is deleted.

## Approaches
1. **A small server of our own that answers the calls the app already makes (chosen).** `firebaseLiveSync.ts` and all screens stay as they are; only the
   three `firebase/*` packages are swapped when building (`npm run build:own`). The Firebase build stays the same, so going back is easy.
2. Supabase or PocketBase on the server. More to install and keep up to date, and all 2,400 lines of `firebaseLiveSync.ts` would have to be rewritten.
3. Only the web pages on the server. Little work, but the limit is the database's, so it would stay.

## Parts
- `server/`: one Node.js program with one package (`ws`) and a SQLite file. It gives out the web pages, checks sign-ins, keeps the records, tells open
  pages of every change at once, and writes a daily backup.
- `server/src/rules.mjs`: `firestore.rules` in JavaScript. The existing rules tests (`firestore.test.js`) run against it unchanged.
- `web-dashboard-and-mobile/src/ownServer/`: stands in for `firebase/app`, `firebase/auth` and `firebase/firestore`.
- `server/tools/`: export from Firebase, import (with the Firebase password hashes, so passwords stay), set a password.

## Switching over
Trial beside the live site with a copy of the data; then, after the owner's yes and between shifts: last export and import, new address for everyone.
Before that: HTTPS address, the ERP's frame address, and the old Android app removed from all phones, because it would go on writing to Firebase.

## Calls made by the builder
SQLite, because there are about 1,250 entries a day and one server. Google sign-in and reset by e-mail do not exist here: the app has no button for the
first, and `tools/set-password.mjs` on the server does the second.
