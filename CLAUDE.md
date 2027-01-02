# NFL LIVE

- The product is the web app in `web-dashboard-and-mobile/`, live on nfllive.web.app.
- **The Kotlin Android app is stopped** (owner's decision, 23 December 2026). Do not change, build, release or delete it: `app/`, `gradle/`, `*.gradle.kts`, `gradle.properties`. `.github/workflows/web-build.yml` refuses such changes. Only the owner can restart it.
- Every screen must work on a phone, a desktop and a TV.
- Saved records keep the field names already in Firestore: phones with the old Android app still write to the same database.
- `server/` is NFL LIVE on the company's own server (not in use yet). Who may read and write is in two places until Firebase is switched off: `firestore.rules` and `server/src/rules.mjs`. Change both.
