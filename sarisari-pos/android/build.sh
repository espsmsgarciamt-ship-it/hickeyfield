#!/usr/bin/env bash
# Builds the APK with Ubuntu's Android tools:
#   apt-get install aapt apksigner zipalign dalvik-exchange android-sdk-platform-23
# Usage: KEYSTORE=my.p12 KEYSTORE_PASS=secret android/build.sh out.apk
# Keep the keystore: an update only installs over the app if it is signed with the same key.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
out=$(realpath -m "${1:?output apk}")
: "${KEYSTORE:?}" "${KEYSTORE_PASS:?}"
jar=${ANDROID_JAR:-/usr/lib/android-sdk/platforms/android-23/android.jar}
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
[ -f "$here/../js/firebase-config.js" ] || echo "Note: js/firebase-config.js is missing, so this build has no online store." >&2
mkdir -p "$work/assets" "$work/classes"
cp -r "$here/../index.html" "$here/../style.css" "$here/../js" "$here/../vendor" "$work/assets/"

aapt2 compile --dir "$here/res" -o "$work/res.zip"
aapt2 link -I "$jar" --manifest "$here/AndroidManifest.xml" -A "$work/assets" -o "$work/app.apk" "$work/res.zip"
javac -nowarn --release 8 -classpath "$jar" -d "$work/classes" "$here"/java/io/github/sarisaripos/*.java
# No --min-sdk-version=26: without it dx refuses lambdas rather than building an app that crashes.
dalvik-exchange --dex --output="$work/classes.dex" "$work/classes"
(cd "$work" && zip -q app.apk classes.dex)
zipalign -f 4 "$work/app.apk" "$work/aligned.apk"
apksigner sign --ks "$KEYSTORE" --ks-pass env:KEYSTORE_PASS --out "$out" "$work/aligned.apk"
rm -f "$out.idsig"
