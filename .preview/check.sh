#!/bin/sh
set -eu
# Run from repository root with Node 22+ in a clean checkout.
work=$(mktemp -d)
export PREVIEW_TEST_CODE=$(node -p "require('crypto').randomBytes(18).toString('base64url')")
export PREVIEW_HASH=$(node -p "require('crypto').createHash('sha256').update(process.env.PREVIEW_TEST_CODE).digest('hex')")
export PREVIEW_SHA=$(git rev-parse HEAD)
node .preview/worker.mjs > "$work/lab.mjs"
for suite in audit flows; do
  sed "s|/tmp/lab.mjs|$work/lab.mjs|" ".preview/$suite.mjs" > "$work/$suite.mjs"
  node "$work/$suite.mjs"
done

node .preview/releases/test.mjs
