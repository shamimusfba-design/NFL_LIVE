# NFL LIVE on the company's own server

One Node.js program: it gives out the web app, checks sign-ins, keeps the records in one SQLite file (`data/nfl-live.db`) and makes a backup every day.
No daily limit and no monthly fee to Firebase.

## What the server needs
- Windows or Linux, switched on day and night, with a UPS. 2 CPU cores, 4 GB memory and 20 GB of free disk are plenty.
- [Node.js](https://nodejs.org) 22.16 or newer (LTS) and Git.
- A second disk, or a folder on another PC, for the backups.
- **An HTTPS address**, for example `https://live.nflbd.com`. Without HTTPS the app cannot be shown inside the ERP, cannot pass entries to the ERP and
  cannot be installed on phones. Plain `http://<server>:8080` is only good for a first look.

## Installing
```
git clone https://github.com/shamimusfba-design/nfl_live.git
cd nfl_live/web-dashboard-and-mobile
npm ci
npm run build:own
cd ../server
npm ci
```
Copy `config.example.json` to `config.json` and set `backups`: the first folder on this PC, the second on the other disk. Then `npm start` and open
`http://localhost:8080`. `http://localhost:8080/api/health` answers `{"ok":true}` while it runs.

### HTTPS, one of these
1. **The server has a fixed public IP.** Let the name point to it, open ports 80 and 443 in the router, and run [Caddy](https://caddyserver.com) beside this
   program with this `Caddyfile`. It gets and renews the certificate by itself.
   ```
   live.nflbd.com {
     reverse_proxy 127.0.0.1:8080
   }
   ```
2. **No fixed public IP.** A Cloudflare Tunnel needs no open port, but the domain's DNS has to be at Cloudflare. The website www.nflbd.com is at Wix, so
   whoever looks after the domain must check first that the website stays as it is, or use another domain.
3. **The company has its own certificate.** Name the two files in `config.json` under `certificate` and `key`, and set `port` to 443. Restart after renewing them.

With 1 or 2, set `"host": "127.0.0.1"` in `config.json`, so that nobody gets around HTTPS.

### Starting by itself
- **Linux:** `/etc/systemd/system/nfl-live.service`, then `systemctl enable --now nfl-live`
  ```
  [Unit]
  Description=NFL LIVE
  After=network.target
  [Service]
  User=nfl
  WorkingDirectory=/opt/nfl_live/server
  ExecStart=/usr/bin/npm start
  Restart=always
  [Install]
  WantedBy=multi-user.target
  ```
- **Windows:** Task Scheduler, a task "At startup", "Run whether user is logged on or not", program `node`, arguments `src\main.mjs`, start in the `server`
  folder; under Settings switch off "Stop the task if it runs longer than" and switch on "If the task fails, restart every 1 minute". Switch off sleep in Windows.

## Bringing the data and passwords over from Firebase
Nothing in Firebase is changed or deleted. The three files hold personal data and password hashes: keep them on the server only, and delete them afterwards.
1. Records: `node tools/export-firebase.mjs export/records.json` with `GOOGLE_TOKEN` set to an access token of an owner of the project.
2. Accounts: `npx firebase-tools auth:export export/accounts.json --format=json --project nfl-live-72213`
3. Firebase Console > Authentication > Users > ⋮ > *Password hash parameters*: copy the text into `export/hash.txt`.
4. Stop the server, then `node tools/import.mjs --records export/records.json --accounts export/accounts.json --hash export/hash.txt --replace`

`--replace` throws away the records that are on this server (the trial's), after a backup. Everybody signs in with the same ID and password as before.

## The day of the change
1. Every phone: remove the old Android app. It goes on writing to Firebase, and those entries do not come here.
2. Between shifts: nobody enters anything, then steps 1 to 4 above once more.
3. Give everybody the new address, and change the address in the ERP.
4. Compare the day's totals of a few lines with the old site before the next shift starts.

## Every day
- **New version:** `git pull`, `npm ci` and `npm run build:own` in `web-dashboard-and-mobile`, `npm ci` in `server`, restart.
- **Backup:** one file a day, `nfl-live-<date>.db`, kept for 60 days. Look now and then whether today's is there.
- **Restoring:** stop the server, move `data/nfl-live.db`, `-wal` and `-shm` away, copy the backup to `data/nfl-live.db`, start.
- **Forgotten password:** an Admin resets it in the app. For the Admin's own: `node tools/set-password.mjs <ID or e-mail>` on the server.
- **Who may do what** is in `src/rules.mjs`, the same rules as `firestore.rules`.

## Checking a change
`npm test` (with `npm ci` done here). It runs the tests of `firestore.rules` and the tests of the live connection.
