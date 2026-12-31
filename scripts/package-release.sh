#!/usr/bin/env sh
# Produce unpublished local release artifacts. Run after pnpm install from the checkout.
set -eu
cd "$(dirname "$0")/.."
root=$(pwd -P)
dest=${1:-"$root/dist/release"}
mkdir -p "$dest"
dest=$(cd "$dest" && pwd -P)
stage=$(mktemp -d "$dest/.candidate-XXXXXX")
python_bin=${PYTHON:-python3}
"$python_bin" -m pip wheel --no-deps ./packages/sdk-python --wheel-dir "$stage"
pnpm --filter @prodspan/sdk pack --pack-destination "$stage"
pnpm --filter @prodspan/agent-bridge pack --pack-destination "$stage"
pnpm --silent --filter @prodspan/api openapi > "$stage/openapi.json"
node scripts/verify-exports.mjs "$stage"
# Check the actual entry points in an isolated consumer outside the pnpm workspace.
# Keep the directory for diagnosis on a failed run.
consumer=$(mktemp -d "${TMPDIR:-/tmp}/prodspan-consumer-XXXXXX")
# Corepack leaves the workspace here. Keep the same pnpm version in the consumer.
node -p 'JSON.stringify({name:"prodspan-consumer", private:true, packageManager:require("./package.json").packageManager})' > "$consumer/package.json"
(
  cd "$consumer"
  # A frozen checkout has tarballs but may lack the registry metadata needed
  # to resolve the published packages' version ranges in a fresh project.
  pnpm add --prefer-offline --ignore-scripts "$stage"/*.tgz
  node --input-type=module <<'NODE'
import { ProdSpan } from "@prodspan/sdk";
import { OpenProductSignalV1Schema } from "@prodspan/sdk/signal";
import { agents, protocol } from "@prodspan/agent-bridge";
import { createRequire } from "node:module";
import assert from "node:assert/strict";
const require = createRequire(import.meta.url);
assert.equal(typeof ProdSpan, "function");
assert.equal(typeof require("@prodspan/sdk").ProdSpan, "function");
assert.equal(typeof OpenProductSignalV1Schema.parse, "function");
assert.equal(typeof require("@prodspan/sdk/signal").OpenProductSignalV1Schema.parse, "function");
assert.equal(agents.parse("codex_cli"), "codex_cli");
assert.equal(protocol, "prodspan.bridge.v1");
NODE
  status=0
  node_modules/.bin/prodspan-agent-bridge > cli.log 2>&1 || status=$?
  if [ "$status" != 2 ] || ! grep -q '^Usage:' cli.log; then cat cli.log; exit 1; fi
  "$python_bin" -m pip install --no-index --no-deps --target=./wheel "$stage"/*.whl
  PYTHONPATH=./wheel "$python_bin" -c 'import pathlib, prodspan; assert pathlib.Path(prodspan.__file__).resolve().is_relative_to(pathlib.Path("wheel").resolve()); assert callable(prodspan.ProdSpanClient)'
)
mv "$stage"/*.tgz "$stage"/*.whl "$stage/openapi.json" "$dest/"
rmdir "$stage"
# Delete only the scratch directory created by mktemp above.
rm -r -- "$consumer"
printf 'Verified package entry points. Local artifacts are in %s\n' "$dest"
