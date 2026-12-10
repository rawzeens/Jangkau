#!/usr/bin/env bash
# Installs the newest Jangkau release on macOS.
#   curl -fsSL https://github.com/rawzeens/Jangkau/releases/latest/download/install.sh | bash
# While the repository is private, use the GitHub CLI instead (signed in with `gh auth login`):
#   gh release download --repo rawzeens/Jangkau --pattern install.sh --output - | bash
set -euo pipefail

REPO="rawzeens/Jangkau"
BUNDLE_ID="io.github.rawzeens.jangkau"

if [[ "$(uname)" != "Darwin" ]]; then
  echo "This installer is for macOS. On Windows run install.ps1 (see the README)."
  exit 1
fi

arch="x64"
if [[ "$(uname -m)" == "arm64" ]] || [[ "$(sysctl -in sysctl.proc_translated 2>/dev/null || echo 0)" == "1" ]]; then
  arch="arm64"
fi
asset="Jangkau-mac-${arch}.dmg"

tmp="$(mktemp -d)"
mount="$tmp/mount"
cleanup() {
  hdiutil detach "$mount" -quiet 2>/dev/null || true
  rm -rf "$tmp"
}
trap cleanup EXIT

# Public download first; a private repository only answers a signed-in GitHub CLI.
download() {
  if curl -fsL --progress-bar -o "$2" "https://github.com/${REPO}/releases/latest/download/$1" 2>/dev/null; then
    return 0
  fi
  if command -v gh >/dev/null 2>&1 && gh auth status >/dev/null 2>&1; then
    echo "Public download not available, using the GitHub CLI…"
    gh release download --repo "$REPO" --pattern "$1" --output "$2" && return 0
  fi
  echo "Could not download $1." >&2
  echo "If the repository is private, install the GitHub CLI (https://cli.github.com), run 'gh auth login'," >&2
  echo "and try again, or download $1 from https://github.com/${REPO}/releases/latest in a browser." >&2
  return 1
}

echo "Downloading Jangkau for $( [[ $arch == arm64 ]] && echo 'Apple silicon' || echo 'Intel' ) Macs…"
download "$asset" "$tmp/Jangkau.dmg"

mkdir -p "$mount"
hdiutil attach "$tmp/Jangkau.dmg" -nobrowse -quiet -mountpoint "$mount"

dest="/Applications"
if [[ ! -w "$dest" ]]; then
  dest="$HOME/Applications"
  mkdir -p "$dest"
fi

updating=0
if [[ -d "$dest/Jangkau.app" ]]; then
  updating=1
fi

osascript -e 'tell application "Jangkau" to quit' >/dev/null 2>&1 || true
sleep 1
rm -rf "$dest/Jangkau.app"
ditto "$mount/Jangkau.app" "$dest/Jangkau.app"
# The build is not notarized by Apple yet; without this macOS refuses to open it.
xattr -dr com.apple.quarantine "$dest/Jangkau.app" 2>/dev/null || true

if [[ $updating == 1 ]]; then
  # Each unsigned build has a new signature, so macOS stops honouring the old
  # Screen Recording and Accessibility switches while still showing them on.
  # Clearing them lets the Allow buttons in Jangkau work again.
  tccutil reset ScreenCapture "$BUNDLE_ID" >/dev/null 2>&1 || true
  tccutil reset Accessibility "$BUNDLE_ID" >/dev/null 2>&1 || true
fi

echo "Installed $dest/Jangkau.app"
echo
echo "To let other computers see and control this Mac, click Allow next to"
echo "Screen Recording and Accessibility in the Jangkau window, switch Jangkau on"
echo "in System Settings, then quit and reopen Jangkau."
open "$dest/Jangkau.app"
