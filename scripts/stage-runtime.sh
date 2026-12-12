#!/usr/bin/env bash
# Shared by the Mac, Windows and Linux packages. Only ship runtime sources.
set -euo pipefail
app="${1:?Missing staging directory}"
cp server.mjs claude-hook.mjs package.json package-lock.json "$app/"
for module in src/*/*.mjs src/routing/local-jev.py; do
  mkdir -p "$app/${module%/*}"
  cp "$module" "$app/$module"
done
cp -R public "$app/"
