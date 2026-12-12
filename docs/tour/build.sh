#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
scratch="$(mktemp -d "${TMPDIR:-/tmp}/supera-webp.XXXXXXXX")"
trap 'rm -rf "$scratch"' EXIT
node render.cjs
"${FFMPEG:-ffmpeg}" -loglevel error -i supera.mp4 -vf 'fps=25/2,scale=1280:720:flags=lanczos' "$scratch/%04d.png"
img2webp -loop 0 -lossy -q 84 -m 4 -d 80 "$scratch"/*.png -o preview.webp
