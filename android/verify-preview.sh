#!/bin/bash
# An offline signer keeps the preview identity between clean CI machines.
# Only a public signed APK is downloaded. Compare its contents with this build.
set -euo pipefail
cd "$(dirname "$0")"
input=build/SuperA-debug.apk
source_file=${1:-}
work=$(mktemp -d build/verify.XXXXXXXX)
trap 'rm -rf "$work"' EXIT
apk="$work/SuperA.apk"
# The installed app reads preview.json, even while the release is queued.
# A separate candidate can be staged without interrupting that feed.
pin_file=preview.json
if [[ -f candidate.json ]]; then pin_file=candidate.json; fi
read -r blob tag < <(python3 - "$pin_file" <<'PY'
import json, re, sys
live = json.load(open('preview.json'))
if not re.fullmatch(r'v\d+\.\d+\.\d+-preview\.[1-9]\d*', live.get('release', '')):
    sys.exit('Keep preview.json pinned to a published release')
pin = json.load(open(sys.argv[1]))
if sys.argv[1] == 'candidate.json':
    if 'release' in pin or pin['versionCode'] <= live['versionCode'] or pin['signer'] != live['signer']:
        sys.exit('Expected a newer, unpublished Android candidate with the same signer')
print(pin['blob'], pin.get('release', ''))
PY
)
[[ $blob =~ ^[0-9a-f]{40}$ ]]
if [[ -n $source_file ]]; then
  cp "$source_file" "$apk"
else
  if [[ -n $tag ]]; then
    [[ $tag =~ ^v[0-9]+\.[0-9]+\.[0-9]+-preview\.[0-9]+$ ]]
    gh release download "$tag" --repo younfor/supera --pattern SuperA-debug.apk --output "$apk"
  else
    # The first publication stages the signed APK in GitHub's Git Data API.
    gh api "repos/younfor/supera/git/blobs/$blob" --jq .content | base64 --decode > "$apk"
  fi
fi
python3 - "$apk" "$pin_file" <<'PY'
import hashlib, json, pathlib, sys
pin = json.load(open(sys.argv[2]))
data = pathlib.Path(sys.argv[1]).read_bytes()
if not (0 < len(data) == pin['size'] <= 8388608 and hashlib.sha256(data).hexdigest() == pin['sha256']):
    sys.exit('Preview APK size or digest does not match the pinned package')
PY
bash companion.sh "$apk" "$work/manifest.json"
python3 - "$work/manifest.json" "$apk" "$input" "$pin_file" <<'PY'
import json, sys, zipfile
pin = json.load(open(sys.argv[4]))
pin.pop('blob')
pin.pop('release', None)
if pin != json.load(open(sys.argv[1])):
    sys.exit('Unexpected Android preview signer or version')
# The independent debug keys produce different signature blocks.
with zipfile.ZipFile(sys.argv[2]) as preview, zipfile.ZipFile(sys.argv[3]) as built:
    if sorted(preview.namelist()) != sorted(built.namelist()) or len(set(preview.namelist())) != len(preview.namelist()):
        sys.exit('Preview APK has a different file list')
    for name in built.namelist():
        if name != "META-INF/LOCAL-DE.RSA" and preview.read(name) != built.read(name):
            sys.exit('Preview APK differs from the source build in ' + name)
PY
cp "$apk" "$input"
cp "$work/manifest.json" build/manifest.json
echo 'Verified the pinned APK against the source build, signer and manifest.'
