#!/bin/bash
# Match the signed public companion to a clean build without using the private key.
set -euo pipefail
cd "$(dirname "$0")"
work=$(mktemp -d build/verify.XXXXXXXX)
trap 'rm -rf "$work"' EXIT
apk="$work/SuperA.apk"
version=$(sed -n 's/.*android:versionName="\([0-9.]*\)".*/\1/p' AndroidManifest.xml)
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
if [[ -n ${1:-} ]]; then
  cp "$1" "$apk"
else
  # A main push and its Android tag can run concurrently.
  for attempt in {1..16}; do
    if gh release download "android-v$version" -R younfor/supera -p SuperA.apk --dir "$work" --clobber; then break; fi
    if [[ "$attempt" == 16 ]]; then exit 1; fi
    sleep 12
  done
fi
bash companion.sh "$apk" "$work/manifest.json"
python3 - "$work" <<'PY'
import json, pathlib, sys, zipfile
directory = pathlib.Path(sys.argv[1])
manifest = json.loads((directory/'manifest.json').read_text())
if manifest['signer'] != pathlib.Path('release.sha256').read_text().strip():
    sys.exit('APK is not signed with the SuperA Android release certificate')
# v2/v3 signatures live outside ZIP entries. Compare every file, including the manifest.
with zipfile.ZipFile(directory/'SuperA.apk') as signed, zipfile.ZipFile('build/SuperA-unsigned.apk') as built:
    if sorted(signed.namelist()) != sorted(built.namelist()) or len(set(signed.namelist())) != len(signed.namelist()):
        sys.exit('Unexpected Android APK file list')
    for name in built.namelist():
        if signed.read(name) != built.read(name):
            sys.exit('Release differs from the source build in ' + name)
PY
mkdir -p build/release
mv "$apk" "$work/manifest.json" build/release/
echo 'Verified the Android release certificate and every APK entry.'
