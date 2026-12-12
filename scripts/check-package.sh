#!/usr/bin/env bash
# Test the actual public tarball with an isolated global prefix and no postinstall.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root"
out="${1:-$root/dist/npm}"
mkdir -p "$out"
scratch="$(mktemp -d "${TMPDIR:-/tmp}/supera-pack.XXXXXXXX")"
trap 'rm -rf "$scratch"' EXIT
name="$(npm pack --silent --ignore-scripts --pack-destination "$scratch")"
tar -tzf "$scratch/$name" > "$scratch/contents"
for module in server.mjs claude-hook.mjs src/*/*.mjs src/routing/local-jev.py; do
  grep -Fxq "package/$module" "$scratch/contents" || { echo "Missing module: $module" >&2; exit 1; }
done
if grep -Eq '^package/(\.env|node_modules/|dist/|test/|\.git|.*\.(p12|keystore|key|log)$)' "$scratch/contents"; then
  echo 'Unexpected private or build files in package.' >&2; exit 1
fi
npm install -g --prefix "$scratch/my prefix" --ignore-scripts --no-audit --no-fund "$scratch/$name"
bin="$scratch/my prefix/bin/supera"
test "$("$bin" --version)" = "$(node -p 'require("./package.json").version')"
"$bin" --help
"$bin" share --help
# Keep argv[1] empty. Passing the entry file as an argument to node -e
# would also start its main service in an environment without hc.
MODULE="$scratch/my prefix/lib/node_modules/@younfor/supera/server.mjs" node --input-type=module -e '
  import { pathToFileURL } from "node:url";
  const server = await import(pathToFileURL(process.env.MODULE).href);
  if (typeof server.createSuperA !== "function") process.exit(1);'
mv "$scratch/$name" "$out/$name"
