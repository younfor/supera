#!/bin/sh
set -eu
# Keep one source of truth with the web and Mac builds. This phase runs before
# Xcode's asset compiler; both paths are declared in the project for sandboxing.
# App Store icons must be opaque even when the source includes an alpha channel.
/usr/bin/sips -z 1024 1024 -s format jpeg -s formatOptions best "$SCRIPT_INPUT_FILE_0" --out "$SCRIPT_OUTPUT_FILE_1" >/dev/null
/usr/bin/sips -s format png "$SCRIPT_OUTPUT_FILE_1" --out "$SCRIPT_OUTPUT_FILE_0" >/dev/null
