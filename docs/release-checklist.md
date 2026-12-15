# Release checklist

## Before every build

1. `npm run lint` and `npm test` pass.
2. `versionCode` raised by one and `versionName` updated in `android/app/build.gradle`; `appVersion` in `app/PocketDashboard.tsx` matches; `CHANGELOG.md` has an entry.
3. Export a backup from the phone before installing a test build.

## Build

```bash
export POCKET_KEYSTORE_FILE=/absolute/path/Pocket-Release-Key.jks
export POCKET_KEYSTORE_PASSWORD=...   # never commit this
export POCKET_KEY_ALIAS=...
npm run android:release
```

Output: `Expense-Studio-<version>.apk` (install directly) and `.aab` (upload to Play), with SHA-256 sums.
The same key must sign every update. Keep the `.jks` file and its password in two safe places outside this repository.

## Device test (each release)

| Check | Result |
|---|---|
| Installs over the previous version and keeps all data | |
| Opens offline, and after a phone restart | |
| Setup, add, edit, copy, delete, undo | |
| Plan: balance + savings goal gives the right spending limit; income raises it | |
| Salary plan: category limits and the lock prompt | |
| Repeating entry appears once on its date | |
| Backup to file, restore on the same phone, totals match | |
| Automatic copy listed and restorable | |
| App lock: PIN on launch and on return; hidden in recent apps | |
| Back button closes sheets, then pages, then leaves the app | |
| Largest system font size: nothing clipped | |
| TalkBack: every button is named | |
| Light and dark themes | |

## Google Play (first release)

1. Create the app in Play Console; enrol in Play App Signing and upload the AAB to **Internal testing**.
2. Fill in App content using `docs/play-store-listing.md`; host the privacy policy and add its address.
3. If the developer account is a personal one created after 13 November 2023: run a **Closed test** with at least 12 testers opted in for 14 days in a row before applying for production.
4. Fix everything in the pre-launch report (crashes, ANRs, accessibility).
5. Production: staged rollout, watch crashes and reviews daily in the first week.

## Hotfix

Raise `versionCode`, fix, run this checklist, upload a new AAB. An older version cannot be installed over a newer one, so a rollback is always a new, higher version.
