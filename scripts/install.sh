#!/usr/bin/env bash
# Installs the newest Jangkau release on macOS and Linux.
#   curl -fsSL https://github.com/rawzeens/Jangkau/releases/latest/download/install.sh | bash
# While the repository is private, use the GitHub CLI instead (signed in with `gh auth login`):
#   gh release download --repo rawzeens/Jangkau --pattern install.sh --output - | bash
set -euo pipefail

REPO="rawzeens/Jangkau"
BUNDLE_ID="io.github.rawzeens.jangkau"

tmp="$(mktemp -d)"
mount="$tmp/mount"
cleanup() {
  hdiutil detach "$mount" -quiet 2>/dev/null || true
  rm -rf "$tmp"
}
trap cleanup EXIT

# Public download first; a private repository only answers a signed-in GitHub CLI.
download() {
  # For testing: take the file from a folder instead.
  if [[ -n "${JANGKAU_FILES:-}" ]]; then
    cp "$JANGKAU_FILES/$1" "$2"
    return
  fi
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

install_linux() {
  if [[ "$(uname -m)" != "x86_64" ]]; then
    echo "Jangkau for Linux needs a 64-bit Intel or AMD processor; this one is $(uname -m)." >&2
    exit 1
  fi

  local start
  if command -v apt-get >/dev/null 2>&1 && [[ -z "${JANGKAU_TARBALL:-}" ]]; then
    echo "Downloading Jangkau for Debian and Ubuntu…"
    download "Jangkau-linux-amd64.deb" "$tmp/jangkau.deb"
    # apt reads the file as its own user.
    chmod 755 "$tmp"
    chmod 644 "$tmp/jangkau.deb"
    pkill -x jangkau 2>/dev/null || true
    echo "Installing (this asks for your password)…"
    sudo apt-get install -y "$tmp/jangkau.deb"
    start="/usr/bin/jangkau"
  else
    echo "Downloading Jangkau for Linux…"
    download "Jangkau-linux-x64.tar.gz" "$tmp/jangkau.tar.gz"
    local dest="$HOME/.local/opt/jangkau"
    mkdir -p "$tmp/new" "$HOME/.local/opt" "$HOME/.local/bin" "$HOME/.local/share/applications"
    tar -xzf "$tmp/jangkau.tar.gz" -C "$tmp/new" --strip-components=1
    [[ -x "$tmp/new/jangkau" ]] || { echo "The download is not complete. Try again." >&2; exit 1; }
    pkill -x jangkau 2>/dev/null || true
    rm -rf "$dest"
    mv "$tmp/new" "$dest"
    ln -sf "$dest/jangkau" "$HOME/.local/bin/jangkau"
    cat > "$HOME/.local/share/applications/jangkau.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=Jangkau
Comment=Open-source remote desktop
Exec="$dest/jangkau"
Icon=$dest/resources/icon.png
Categories=Network;
StartupWMClass=jangkau
EOF
    start="$dest/jangkau"
  fi

  echo "Installed. Open Jangkau from your applications menu."
  if [[ -z "${JANGKAU_NO_START:-}" && -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]]; then
    nohup "$start" >/dev/null 2>&1 &
  fi
}

case "$(uname)" in
  Darwin) ;;
  Linux)
    install_linux
    exit 0
    ;;
  *)
    echo "This installer is for macOS and Linux. On Windows run install.ps1 (see the README)."
    exit 1
    ;;
esac

arch="x64"
if [[ "$(uname -m)" == "arm64" ]] || [[ "$(sysctl -in sysctl.proc_translated 2>/dev/null || echo 0)" == "1" ]]; then
  arch="arm64"
fi
asset="Jangkau-mac-${arch}.dmg"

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

# Jangkau must really have quit before its files are replaced: a copy still running
# from a deleted bundle fails every macOS permission check, and `open` below would
# only bring that old copy to the front instead of starting the new version.
APP_PROCESS="${JANGKAU_PROCESS:-Jangkau}"
running() { pgrep -x "$APP_PROCESS" >/dev/null 2>&1; }
wait_quit() {
  local i
  for ((i = 0; i < $1; i++)); do
    running || return 0
    sleep 0.5
  done
  ! running
}
if running; then
  echo "Quitting Jangkau…"
  # In the background: macOS may first ask whether Terminal may control Jangkau.
  osascript -e "tell application \"$APP_PROCESS\" to quit" >/dev/null 2>&1 &
  quitter=$!
  disown "$quitter" 2>/dev/null || true
  wait_quit 30 || { pkill -x "$APP_PROCESS" 2>/dev/null || true; wait_quit 10; } || { pkill -9 -x "$APP_PROCESS" 2>/dev/null || true; wait_quit 4; } || true
  kill "$quitter" 2>/dev/null || true
  if running; then
    echo "Jangkau is still running. Quit it from its menu bar icon and run this installer again." >&2
    exit 1
  fi
fi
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
