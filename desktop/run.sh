#!/usr/bin/env bash
# Run from a source checkout, or alongside the packaged Linux executable.
set -eu
cd "$(dirname "$0")"
if [[ ! -t 0 ]]; then
  for term in x-terminal-emulator gnome-terminal konsole xterm; do
    command -v "$term" >/dev/null 2>&1 || continue
    if [[ $term == gnome-terminal ]]; then
      exec "$term" -- bash "$PWD/${0##*/}"
    fi
    exec "$term" -e bash "$PWD/${0##*/}"
  done
  echo "Run this script in a terminal to keep the service open." >&2
  exit 1
fi
if [[ -x ./SuperA && -f ./app/desktop/host.mjs ]]; then
  exec ./SuperA
fi
exec go run . --source
