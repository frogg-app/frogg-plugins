#!/usr/bin/env bash
# The source of this plugin is plugins/workers in frogg-app/frogg. This builds it at the commit below;
# needs Docker. To release: set the commit, copy its frogg-plugin.json here (its version must be new).
set -euo pipefail
commit=436406f888b6bd1f7b0129f8999e9529ab0aa728
cd "$(dirname "$0")"
root=$(cd ../../.. && pwd)

# Below the root, so that npm finds this repository's esbuild.
mkdir -p "$root/.frogg"
work=$(mktemp -d "$root/.frogg/workers-XXXXXX")
trap 'rm -rf "$work"' EXIT
git init -q "$work/src"
git -C "$work/src" remote add origin https://github.com/frogg-app/frogg.git
git -C "$work/src" sparse-checkout set plugins/workers apps/compute-worker
git -C "$work/src" fetch -q --depth 1 --filter=blob:none origin "$commit"
git -C "$work/src" checkout -q "$commit"

# The index is made from the manifest here.
diff -u "$work/src/plugins/workers/frogg-plugin.json" frogg-plugin.json || {
  echo "error: frogg-plugin.json is not the one at $commit; copy it from there" >&2
  exit 1
}
bash "$work/src/plugins/workers/scripts/package.sh" "$work/out"
rm -rf dist assets
cp -R "$work/out/dist" "$work/out/assets" "$work/out/README.md" .
