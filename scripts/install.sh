#!/usr/bin/env bash
# Installs the newest Jangkau release on macOS.
#   curl -fsSL https://github.com/rawzeens/Jangkau/releases/latest/download/install.sh | bash
set -euo pipefail

REPO="rawzeens/Jangkau"

if [[ "$(uname)" != "Darwin" ]]; then
  echo "This installer is for macOS. On Windows run install.ps1 (see the README)."
  exit 1
fi

arch="x64"
if [[ "$(uname -m)" == "arm64" ]] || [[ "$(sysctl -in sysctl.proc_translated 2>/dev/null || echo 0)" == "1" ]]; then
  arch="arm64"
fi

url="https://github.com/${REPO}/releases/latest/download/Jangkau-mac-${arch}.dmg"
tmp="$(mktemp -d)"
mount="$tmp/mount"
cleanup() {
  hdiutil detach "$mount" -quiet 2>/dev/null || true
  rm -rf "$tmp"
}
trap cleanup EXIT

echo "Downloading Jangkau for $( [[ $arch == arm64 ]] && echo 'Apple silicon' || echo 'Intel' ) Macs…"
curl -fL --progress-bar -o "$tmp/Jangkau.dmg" "$url"

mkdir -p "$mount"
hdiutil attach "$tmp/Jangkau.dmg" -nobrowse -quiet -mountpoint "$mount"

dest="/Applications"
if [[ ! -w "$dest" ]]; then
  dest="$HOME/Applications"
  mkdir -p "$dest"
fi

osascript -e 'tell application "Jangkau" to quit' >/dev/null 2>&1 || true
sleep 1
rm -rf "$dest/Jangkau.app"
ditto "$mount/Jangkau.app" "$dest/Jangkau.app"
# The build is not notarized by Apple yet; without this macOS refuses to open it.
xattr -dr com.apple.quarantine "$dest/Jangkau.app" 2>/dev/null || true

echo "Installed $dest/Jangkau.app"
open "$dest/Jangkau.app"
