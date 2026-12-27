#!/usr/bin/env bash
# Reproduce verify-all.mjs's cold-install packaging step as a standalone gate check.
set -euo pipefail
repo="$(cd "$(dirname "$0")/../.." && pwd)"
tmp="$(mktemp -d "${TMPDIR:-/tmp}/dshm-delivery-cold.XXXXXX")"
trap 'rm -rf "$tmp"' EXIT
export npm_config_cache="${npm_config_cache:-/tmp/dshm-npm-cache}"
export npm_config_logs_dir="${npm_config_logs_dir:-/tmp/dshm-npm-logs}"
(cd "$repo/bundle" && npm pack --pack-destination "$tmp" --json > "$tmp/pack.json")
tgz="$(find "$tmp" -maxdepth 1 -type f -name '*.tgz' -print -quit)"
test -n "$tgz"
tar -xzf "$tgz" -C "$tmp"
cd "$repo"
node tests/cold-install-smoke.mjs "$tmp/package"
