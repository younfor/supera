#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
scratch="$(mktemp -d "${TMPDIR:-/tmp}/supera-promo.XXXXXXXX")"
trap 'rm -rf "$scratch"' EXIT
encoder="${FFMPEG:-ffmpeg}"

# Full-resolution master and a still for the player.
if [[ "${USE_MASTER:-0}" != 1 ]]; then
  node render.cjs
fi
WIDTH=1920 node render.cjs --frame 2.58 poster.jpg

# Two-pass encode for GitHub's attachment limit. Keep 60 unique frames a second.
# Use a finished brand frame as the first-frame preview in a paused player.
inline() {
  "$encoder" -loglevel error -y -i supera.mp4 -i poster.jpg \
    -filter_complex "[0:v]scale=1920:1080:flags=lanczos[v];[1:v]scale=1920:1080:out_color_matrix=bt709:out_range=tv[p];[v][p]overlay=enable='eq(n,0)':repeatlast=1[display]" \
    -map '[display]' -map 0:a:0 -c:v libx264 -pix_fmt yuv420p -b:v 1660k \
    -preset medium -g 120 -color_primaries bt709 -color_trc bt709 -colorspace bt709 \
    -passlogfile "$scratch/inline" "$@"
}
inline -pass 1 -an -f null /dev/null
inline -pass 2 -c:a aac -b:a 128k -movflags +faststart supera-inline.mp4
[[ $(wc -c < supera-inline.mp4) -lt 10000000 ]] || { echo "Check the inline attachment size." >&2; exit 1; }

# Short silent loop for clients that only render images. Trim at shot boundaries.
"$encoder" -loglevel error -i supera.mp4 -vf \
  "select='between(t,0,1.99)+between(t,6.2,8.49)+between(t,10.6,12.79)+between(t,15.5,17.79)+between(t,20.2,22.39)+between(t,37.2,39.19)',setpts=N/60/TB,fps=20,scale=1152:648:flags=lanczos" \
  "$scratch/%04d.png"
img2webp -loop 0 -lossy -q 80 -m 4 -d 50 "$scratch"/*.png -o preview.webp
