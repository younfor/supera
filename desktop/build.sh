#!/usr/bin/env bash
# Cross-compile dependency-free native launchers and stage the locked JS
# dependencies once. No browser, Node runtime, terminal daemon or user data.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
out="${1:-$root/desktop/dist}"
mkdir -p "$out"
out="$(cd "$out" && pwd)"
stage="$(mktemp -d "${TMPDIR:-/tmp}/supera-desktop.XXXXXXXX")"
trap 'rm -rf "$stage"' EXIT
export COPYFILE_DISABLE=1
app="$stage/SuperA/app"
mkdir -p "$app/desktop"
cd "$root"
cp ./*.mjs package.json package-lock.json local-jev.py "$app/"
cp desktop/host.mjs "$app/desktop/"
cp -R public "$app/"
cp LICENSE THIRD_PARTY_NOTICES.md desktop/README.md "$stage/SuperA/"
go_license="$(go env GOROOT)/LICENSE"
if [[ ! -f "$go_license" ]]; then go_license="$(go env GOROOT)/../LICENSE"; fi
cp "$go_license" "$stage/SuperA/LICENSE-Go"
npm ci --prefix "$app" --omit=dev --ignore-scripts --no-audit --no-fund
cd "$root/desktop"
for os in linux windows; do
  if [[ $os == linux ]]; then
    cp run.sh "$stage/SuperA/SuperA.sh"
    executable=SuperA
  else
    rm -f "$stage/SuperA/SuperA.sh" "$stage/SuperA/SuperA"
    executable=SuperA.exe
  fi
  for arch in amd64 arm64; do
    name="SuperA-$os-$arch"
    CGO_ENABLED=0 GOOS="$os" GOARCH="$arch" go build -buildvcs=false -trimpath \
      -ldflags="-s -w" -o "$stage/SuperA/$executable" .
    if [[ $os == windows ]]; then
      (cd "$stage" && zip -q -X -r "$name.zip" SuperA)
      mv "$stage/$name.zip" "$out/"
    else
      tar -C "$stage" -czf "$stage/$name.tar.gz" SuperA
      mv "$stage/$name.tar.gz" "$out/"
    fi
    echo "Built $name"
  done
done
