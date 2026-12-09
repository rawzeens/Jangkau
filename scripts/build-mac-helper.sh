#!/usr/bin/env bash
# Builds the macOS input helper as a universal (Apple silicon + Intel) binary.
set -euo pipefail

cd "$(dirname "$0")/.."

if [[ "$(uname)" != "Darwin" ]]; then
  echo "Skipping macOS input helper: not on macOS."
  exit 0
fi

out="build/helper"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$out"

for arch in arm64 x86_64; do
  swiftc -O \
    -target "${arch}-apple-macos11.0" \
    -o "$tmp/jangkau-input-$arch" \
    native/mac/JangkauInput.swift
done

lipo -create "$tmp/jangkau-input-arm64" "$tmp/jangkau-input-x86_64" -output "$out/jangkau-input"
codesign --force --sign - "$out/jangkau-input" >/dev/null
chmod +x "$out/jangkau-input"
lipo -info "$out/jangkau-input"
