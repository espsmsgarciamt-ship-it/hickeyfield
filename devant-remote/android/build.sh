#!/bin/sh
# Builds devant-remote.apk without Gradle. Needs a JDK (17+), Python 3 and the Android SDK:
#   BUILD_TOOLS=…/build-tools/36.0.0 PLATFORM=…/platforms/android-34 KEYSTORE=my.jks KEYSTORE_PASS=… ./build.sh
# An update only installs over the old app if it is signed with the same KEYSTORE.
set -eu
cd "$(dirname "$0")"
rm -rf build && mkdir -p build/assets build/classes build/dex
python3 make_page.py build/assets/page.html
"$BUILD_TOOLS/aapt2" compile --dir res -o build/res.zip
"$BUILD_TOOLS/aapt2" link -I "$PLATFORM/android.jar" --manifest AndroidManifest.xml -A build/assets \
    --java build/gen -o build/base.apk build/res.zip
javac -nowarn --release 11 -cp "$PLATFORM/android.jar" -d build/classes \
    build/gen/ph/devantremote/R.java src/ph/devantremote/*.java
"$BUILD_TOOLS/d8" --release --min-api 26 --lib "$PLATFORM/android.jar" --output build/dex \
    $(find build/classes -name '*.class')
python3 -c "import zipfile; zipfile.ZipFile('build/base.apk','a',zipfile.ZIP_DEFLATED).write('build/dex/classes.dex','classes.dex')"
"$BUILD_TOOLS/zipalign" -f 4 build/base.apk build/aligned.apk
"$BUILD_TOOLS/apksigner" sign --ks "$KEYSTORE" --ks-pass env:KEYSTORE_PASS --out build/devant-remote.apk build/aligned.apk
"$BUILD_TOOLS/apksigner" verify build/devant-remote.apk
ls -l build/devant-remote.apk
