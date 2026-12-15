#!/usr/bin/env bash
# Builds the signed release APK and the Play Store bundle (AAB).
# Needs JDK 21, the Android SDK (platform 36, build-tools 35+), and three variables:
#   POCKET_KEYSTORE_FILE      absolute path to the .jks release key
#   POCKET_KEYSTORE_PASSWORD  its password
#   POCKET_KEY_ALIAS          the key alias
# The same key must sign every update, or Android refuses to install over the old app.
set -euo pipefail
cd "$(dirname "$0")/.."

for name in POCKET_KEYSTORE_FILE POCKET_KEYSTORE_PASSWORD POCKET_KEY_ALIAS; do
  if [ -z "${!name:-}" ]; then echo "Missing $name. Nothing was built." >&2; exit 1; fi
done
[ -f "$POCKET_KEYSTORE_FILE" ] || { echo "Keystore not found at $POCKET_KEYSTORE_FILE" >&2; exit 1; }

version=$(sed -n 's/.*versionName "\(.*\)".*/\1/p' android/app/build.gradle)
out="${POCKET_OUTPUT_DIR:-../../outputs}"
mkdir -p "$out"

npm run mobile:sync
(cd android && bash ./gradlew --no-daemon assembleRelease bundleRelease)

cp android/app/build/outputs/apk/release/app-release.apk "$out/Expense-Studio-$version.apk"
cp android/app/build/outputs/bundle/release/app-release.aab "$out/Expense-Studio-$version.aab"
shasum -a 256 "$out/Expense-Studio-$version.apk" "$out/Expense-Studio-$version.aab" > "$out/Expense-Studio-$version-SHA256.txt"
echo "Built $out/Expense-Studio-$version.apk and .aab"
