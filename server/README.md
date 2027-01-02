# NFL LIVE on the company's own server

One Node.js program: it gives out the web app, checks sign-ins, keeps the records in one SQLite file (`data/nfl-live.db`) and makes a backup every day.
No daily limit and no monthly fee to Firebase.

## What the server needs
- Windows or Linux, switched on day and night, with a UPS. 2 CPU cores and 4 GB memory are enough: with 456,000 made-up records (1,250 a day for a year)
  and 100 open pages it used 0.6 GB of memory, and a saved entry was on all pages within 23 ms.
- Disk: that year is 0.4 GB, but 60 daily copies of it are 23 GB. 100 GB for the backups, or a smaller `keepBackupsDays`.
- [Node.js](https://nodejs.org) 24 LTS (22.16 or newer works), and Git unless the package below is used.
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

### Without Git and GitHub
`sh tools/make-package.sh` (on a PC with Git, npm and zip) makes `package/nfl-live-server.zip`: the program, the built web app and everything they need.
On the server: Node.js, unpack, copy `config.example.json` to `config.json`, `npm start`. There the data lies in `nfl-live-data` beside the `nfl-live`
folder, so that an update, which replaces `nfl-live/server` and `nfl-live/web`, does not touch it. Keep `config.json`.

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
- **Windows:** in PowerShell as Administrator, with the package in `D:\nfl-live`. The second trigger starts the program again within a minute if it ever
  stops. `LOCAL SERVICE` cannot write to a folder on another PC: the backup folders have to be disks of this server.
  ```
  mkdir D:\nfl-live-data
  icacls D:\nfl-live-data /grant "*S-1-5-19:(OI)(CI)M"
  $action = New-ScheduledTaskAction -Execute "C:\Program Files\nodejs\node.exe" -Argument "--disable-warning=ExperimentalWarning src\main.mjs" -WorkingDirectory "D:\nfl-live\server"
  $triggers = (New-ScheduledTaskTrigger -AtStartup), (New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Minutes 1))
  $settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
  $who = New-ScheduledTaskPrincipal -UserId "LOCALSERVICE" -LogonType ServiceAccount
  Register-ScheduledTask "NFL LIVE" -Action $action -Trigger $triggers -Settings $settings -Principal $who
  powercfg /change standby-timeout-ac 0
  ```
  Look at the task's Triggers tab afterwards: the second one must say "indefinitely". Not tried on a real Windows server yet.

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
- **Something is wrong:** look in the file named under `log` in `config.json`.

## Checking a change
`npm test` (with `npm ci` done here, Node.js 22 or 24). It runs the tests of `firestore.rules` and the tests of the live connection.
