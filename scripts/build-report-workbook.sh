#!/bin/sh
# Build the optional browser renderer and its matching Go runtime together.
set -eu
out=${1:?supply a local asset directory}
mkdir -p "$out"
export GOWORK=off
GOOS=js GOARCH=wasm go build -mod=readonly -trimpath -ldflags="-s -w" -o "$out/workbook.wasm" ./scripts/report-workbook
cp "$(go env GOROOT)/lib/wasm/wasm_exec.js" "$out/wasm_exec.js"
