#!/usr/bin/env bash
# Builds the Anamnesies Android app (build/anamnesies.apk) with the Android SDK's build tools – no Gradle.
# Needs ANDROID_HOME (or the default SDK folder), build-tools 36, platform android-36 and a JDK 17.
# Signed with the Android debug key (~/.android/debug.keystore) so updates install over each other.
set -euo pipefail
cd "$(dirname "$0")"
SDK="${ANDROID_HOME:-${LOCALAPPDATA:-$HOME/AppData/Local}/Android/Sdk}"
BT="$SDK/build-tools/36.0.0"
JAR="$SDK/platforms/android-36/android.jar"
EXE=""; BAT=""; case "$(uname -s)" in MINGW*|MSYS*|CYGWIN*) EXE=".exe"; BAT=".bat";; esac
VERSION_NAME="${VERSION_NAME:-0.1.0}"
VERSION_CODE="${VERSION_CODE:-$(date +%s | cut -c1-9)}"
KEYSTORE="${KEYSTORE:-$HOME/.android/debug.keystore}"

rm -rf build && mkdir -p build/gen build/classes build/dex
"$BT/aapt2$EXE" compile --dir res -o build/res.zip
"$BT/aapt2$EXE" link -o build/unsigned.apk -I "$JAR" --manifest AndroidManifest.xml -A assets \
  --java build/gen --min-sdk-version 26 --target-sdk-version 34 \
  --version-code "$VERSION_CODE" --version-name "$VERSION_NAME" build/res.zip
javac --release 11 -encoding UTF-8 -cp "$JAR" -d build/classes $(find src build/gen -name '*.java')
"$BT/d8$BAT" --release --min-api 26 --lib "$JAR" --output build/dex $(find build/classes -name '*.class')
(cd build/dex && jar -uf0M ../unsigned.apk classes.dex 2>/dev/null) || \
  python -c "import zipfile,sys; zipfile.ZipFile(sys.argv[1],'a').write(sys.argv[2],'classes.dex')" build/unsigned.apk build/dex/classes.dex
"$BT/zipalign$EXE" -f -p 4 build/unsigned.apk build/aligned.apk
"$BT/apksigner$BAT" sign --ks "$KEYSTORE" --ks-pass pass:android --key-pass pass:android \
  --out build/anamnesies.apk build/aligned.apk
"$BT/apksigner$BAT" verify build/anamnesies.apk
echo "build/anamnesies.apk ($VERSION_NAME, $VERSION_CODE)"
