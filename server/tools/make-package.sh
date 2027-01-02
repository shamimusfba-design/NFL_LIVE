#!/bin/sh
# Packs everything the server needs into one zip, for a server without Git and GitHub: nfl-live/{server,web}. Needs npm, zip and the internet.
set -e
cd "$(dirname "$0")/.."
( cd ../web-dashboard-and-mobile && npm ci --no-audit --no-fund >/dev/null && npm run build:own >/dev/null )
rm -rf package && mkdir -p package/nfl-live/server
cp -r src package.json package-lock.json package/nfl-live/server/
mkdir package/nfl-live/server/tools && cp tools/*.mjs tools/*.ps1 package/nfl-live/server/tools/
( cd package/nfl-live/server && npm ci --omit=dev --no-audit --no-fund >/dev/null )
cp -r ../web-dashboard-and-mobile/dist-own package/nfl-live/web
# In the package the web pages lie beside the server, and the data outside both, so that an update never touches them.
cat > package/nfl-live/server/config.example.json <<'J'
{
  "port": 8080,
  "host": "127.0.0.1",
  "web": "../web",
  "data": "../../nfl-live-data/nfl-live.db",
  "backups": ["../../nfl-live-data/backups"],
  "keepBackupsDays": 60,
  "log": "../../nfl-live-data/logs/server.log",
  "certificate": "",
  "key": ""
}
J
git rev-parse --short HEAD > package/nfl-live/VERSION.txt
( cd package && zip -qr nfl-live-server.zip nfl-live )
ls -l package/nfl-live-server.zip
