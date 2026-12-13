#!/bin/bash
# Local debug by default. Production builds never create a new signing key.
set -euo pipefail
cd "$(dirname "$0")"
SDK="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
TOOLS="$SDK/build-tools/${BUILD_TOOLS:-35.0.0}"
PLATFORM="$SDK/platforms/android-${COMPILE_SDK:-36}/android.jar"
if [[ ! -f "$PLATFORM" || ! -x "$TOOLS/aapt2" ]]; then
  echo "Set ANDROID_HOME, BUILD_TOOLS and COMPILE_SDK to an installed Android SDK." >&2
  exit 1
fi

case "${1:-}" in ""|--unsigned|--release) ;; *) echo "Usage: $0 [--unsigned|--release]" >&2; exit 2 ;; esac
mkdir -p build
JAR=build/zxing-core-3.5.3.jar
SHA=8d8064c1636fdaef7189dd9055c7d59950a8940a12f2293956446ec3c109fd82
verify_jar() { echo "$SHA  $1" | shasum -a 256 -c -; }
if [[ ! -f "$JAR" ]]; then
  # Shared CI runners can hit Maven Central's rate limit. Check the pinned
  # digest before making either download visible to this or another build.
  partial=$(mktemp "$JAR.XXXXXX")
  trap 'rm -f "$partial"' EXIT
  for base in https://repo.maven.apache.org/maven2 https://maven-central.storage-download.googleapis.com/maven2; do
    if curl -fsSL --connect-timeout 10 --max-time 45 --proto '=https' --proto-redir '=https' \
        "$base/com/google/zxing/core/3.5.3/core-3.5.3.jar" -o "$partial" && verify_jar "$partial"; then
      mv "$partial" "$JAR"
      break
    fi
  done
  [[ -f "$JAR" ]] || { echo "Cannot download a verified ZXing Core JAR" >&2; exit 1; }
  rm -f "$partial"
  trap - EXIT
fi
verify_jar "$JAR"
OUT=$(mktemp -d build/apk.XXXXXX)
trap 'rm -rf "$OUT"' EXIT
mkdir -p "$OUT"/{gen,classes,dex,test}
javac -encoding UTF-8 --release 8 -cp "$JAR" -d "$OUT/test" \
  src/com/supera/phone/{PairLink,QrDecoder,UpdatePolicy}.java test/{PairLinkTest,UpdatePolicyTest}.java
java -cp "$JAR:$OUT/test" com.supera.phone.PairLinkTest
java -cp "$JAR:$OUT/test" com.supera.phone.UpdatePolicyTest

cp -R res "$OUT/res"
mkdir -p "$OUT/res/drawable-nodpi"
cp ../public/icon-512.png "$OUT/res/drawable-nodpi/brand.png"
"$TOOLS/aapt2" compile --dir "$OUT/res" -o "$OUT/resources.zip"
"$TOOLS/aapt2" link -o "$OUT/raw.apk" -I "$PLATFORM" --manifest AndroidManifest.xml \
  --java "$OUT/gen" -A assets "$OUT/resources.zip"
javac -encoding UTF-8 --release 8 -cp "$PLATFORM:$JAR" -d "$OUT/classes" \
  "$OUT"/gen/com/supera/phone/R.java src/com/supera/phone/*.java
jar cf "$OUT/app.jar" -C "$OUT/classes" .
"$TOOLS/d8" --release --min-api 26 --lib "$PLATFORM" --output "$OUT/dex" "$OUT/app.jar" "$JAR"
# Avoid packing the builder's UID, GID and local timestamp in the APK.
(cd "$OUT/dex" && TZ=UTC touch -t 200001010000 classes.dex && TZ=UTC zip -q -X ../raw.apk classes.dex)
"$TOOLS/zipalign" -f 4 "$OUT/raw.apk" "$OUT/aligned.apk"
if [[ ${1:-} == --unsigned ]]; then
  mv "$OUT/aligned.apk" build/SuperA-unsigned.apk
  exit 0
fi
if [[ ${1:-} == --release ]]; then
  keys="${SUPERA_ANDROID_KEY_DIR:-$HOME/.config/supera/android-release}"
  mkdir -p build/release
  "$TOOLS/apksigner" sign --ks "$keys/release.p12" --ks-key-alias supera-release \
    --ks-pass "file:$keys/pass" --v1-signing-enabled false --v4-signing-enabled false --out "$OUT/SuperA.apk" "$OUT/aligned.apk"
  bash companion.sh "$OUT/SuperA.apk" "$OUT/manifest.json"
  grep -Fq '"signer":"'"$(cat release.sha256)"'"' "$OUT/manifest.json" || { echo "Wrong release signer" >&2; exit 1; }
  mv "$OUT/SuperA.apk" "$OUT/manifest.json" build/release/
  shasum -a 256 build/release/SuperA.apk
  exit 0
fi

key=build/debug.p12
if [[ ! -f $key ]]; then
  (umask 077; keytool -genkeypair -noprompt -keystore build/debug.p12 -storetype PKCS12 \
    -storepass android -keypass android -keyalg RSA -keysize 2048 -validity 10000 \
    -alias local-debug -dname "CN=SuperA Local Debug")
fi
APK=build/SuperA-debug.apk
"$TOOLS/apksigner" sign --ks "$key" --ks-pass pass:android --out "$APK" "$OUT/aligned.apk"
"$TOOLS/apksigner" verify --verbose "$APK"
shasum -a 256 "$APK"
bash companion.sh "$APK" build/manifest.json
