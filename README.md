# Jangkau

Open-source remote desktop for macOS, Windows and Linux. Install it on two computers, type the other computer's 9-digit ID, and you see its screen and can use its mouse and keyboard. Sessions have no time limit, and there is no account to create.

*Jangkau* is Malay for "reach".

## Install

Copy the line for your system, paste it and press Enter. Jangkau opens when it is done. To update, run the same line again.

**macOS** (Apple silicon and Intel), in Terminal:

```sh
curl -fsSL https://github.com/rawzeens/Jangkau/releases/latest/download/install.sh | bash
```

Every step, including the two macOS permissions, is in the [Mac install guide](docs/install-mac.md).

**Windows 10 and 11**, in PowerShell:

```powershell
irm https://github.com/rawzeens/Jangkau/releases/latest/download/install.ps1 | iex
```

**Linux** (64-bit Intel or AMD), in a terminal:

```sh
curl -fsSL https://github.com/rawzeens/Jangkau/releases/latest/download/install.sh | bash
```

On Debian, Ubuntu and Mint this installs a package and asks for your password. On other distributions it installs for your user only. Linux support is new: see [what works on Linux](#linux).

The scripts download the newest release from this repository, install it and start it. You can also download the files yourself from [Releases](https://github.com/rawzeens/Jangkau/releases/latest):

| File | For |
|---|---|
| `Jangkau-mac-arm64.dmg` | Macs with Apple silicon (M1 and later) |
| `Jangkau-mac-x64.dmg` | Macs with an Intel processor |
| `Jangkau-Setup.exe` | Windows 10 and 11, 64-bit; installs for the current user, no admin rights |
| `Jangkau-linux-amd64.deb` | Debian, Ubuntu and Mint, 64-bit |
| `Jangkau-linux-x64.tar.gz` | Other Linux distributions, 64-bit |

The app checks this repository for new releases and shows a download link when one is out.

### Linux

| | On Linux |
|---|---|
| See and control other computers, send files | Yes |
| Let others see this computer | Yes on Xorg. On Wayland the system asks which screen to share, and unattended access may not work |
| Let others use this computer's mouse and keyboard | Not yet |
| Open at login | Not yet |

Some desktops, GNOME for example, show no tray icons. Open Jangkau again from the applications menu to get its window back.

### Unsigned builds

The releases are not signed with an Apple Developer ID or a Windows code-signing certificate yet.

- **macOS:** a DMG downloaded in a browser is blocked the first time it opens. Go to System Settings → Privacy & Security and click *Open Anyway*. The install script avoids this by removing the download flag. Because the signature changes with every build, macOS stops honouring Screen Recording and Accessibility after an update, even if the switches still look on. The install script clears them; after a DMG update, see [Updating](docs/install-mac.md#updating).
- **Windows:** a downloaded `Jangkau-Setup.exe` shows "Windows protected your PC". Click *More info* → *Run anyway*. The PowerShell installer does not trigger this.

## Uninstall

Quit Jangkau first, from its icon in the menu bar or tray. The second step on each system deletes your settings, Jangkau ID, unattended password and logs; skip it to keep them for later. Received files stay in `Downloads/Jangkau`.

**macOS**

1. Drag **Jangkau** from Applications to the Trash.
2. In Terminal:
   ```sh
   rm -rf ~/Library/Application\ Support/Jangkau
   tccutil reset ScreenCapture io.github.rawzeens.jangkau
   tccutil reset Accessibility io.github.rawzeens.jangkau
   ```

**Windows**

1. Settings → Apps → Installed apps (*Apps & features* on Windows 10) → **Jangkau** → **Uninstall**.
2. In PowerShell:
   ```powershell
   Remove-Item -Recurse -Force "$env:APPDATA\Jangkau"
   ```

**Linux**

1. On Debian, Ubuntu and Mint:
   ```sh
   sudo apt remove jangkau
   ```
   On other distributions:
   ```sh
   rm -rf ~/.local/opt/jangkau ~/.local/bin/jangkau ~/.local/share/applications/jangkau.desktop
   ```
2. In a terminal:
   ```sh
   rm -rf ~/.config/Jangkau
   ```

## First start on a Mac

A Mac that should be viewed or controlled needs two switches in System Settings → Privacy & Security:

- **Screen Recording**, so the other side can see the screen. Quit and reopen Jangkau after switching it on.
- **Accessibility**, so the other side can move the mouse and type.

The Jangkau window lists both with an *Allow* button. A Mac that only reaches other computers needs neither. Every click is in [docs/install-mac.md](docs/install-mac.md#5-allow-screen-recording-and-accessibility).

## Using it

**Your ID** is under *This Mac* (*This Computer* on Windows) in the main window. Give it to the person who should reach your computer.

**To reach another computer**, type its ID in the field at the top of the sidebar and click *Connect*, or pick it under *Recents*. The person there sees a prompt with three choices: *Allow Control*, *View Only* or *Decline*. Nobody answering counts as declining after 30 seconds.

**While someone is connected**, the computer being reached shows a bar at the top of the screen with who is connected, *Stop Control* and *End Session*. The bar stays until the session ends and, where the system supports it, is left out of the picture sent to the viewer. The tray icon changes too.

**Unattended access** is for your own computers: set a password on the computer to be reached, then click *Use Password* under the ID field and connect with it. No prompt appears, the bar still does. Five wrong passwords lock unattended access for 10 minutes.

**In the session window:**

- Click the remote screen to send your keyboard to it; click the toolbar to take it back.
- The display menu switches between the remote computer's screens.
- The quality menu: Low Bandwidth (15 fps, up to 1280 px wide), Balanced (30 fps, up to 2560 px), Sharp (30 fps, full resolution). The video uses the graphics chip (H.264) where there is one, and adapts to the network.
- *⌘ as Ctrl* appears when a Mac controls a Windows PC, so ⌘C, ⌘V and the rest do what you expect.
- *Send File…*, or drop files on the window. They land in `Downloads/Jangkau` on the other computer.
- Copied text and pictures move between both computers while control is on. Files you copy on your computer are sent when you paste (⌘V or Ctrl+V); paste again once they arrive. Copying files back from the other computer, and copying folders, do not work yet. Switch clipboard sharing off in Settings.
- The status line shows round-trip time, the input delay (how long clicks and keys take to reach the other computer and back), frame rate, resolution, whether the connection is direct or relayed, the video codec (*hw* when the graphics chip encodes it) and, when the picture is held back, whether the network or the other computer's processor is the reason. Hover it for encoder, decoder and bitrate details. If clicks and keys stop getting through while the picture keeps coming, a notice says so.

**Desktop pet:** switch it on in Settings and a small 3D cat follows your cursor. It sits when you stop, sleeps after 30 seconds, and looks around, cheers up or droops as a connection starts, works or fails. Clicks go through it, and it hides while someone views your computer.

**When a connection fails**, the session window says which step did not work. *No direct connection* means the other computer was found but no link could be made: turn off any VPN (Cloudflare WARP, for example) on both computers, or add a TURN relay under Settings → Connection server. Each failed attempt is also written to `jangkau.log`, without network addresses; on a Mac it is in `~/Library/Application Support/Jangkau/logs`.

## How it works

Each computer registers its ID on a [PeerJS](https://peerjs.com) connection server; by default that is the free public server at `0.peerjs.com`. The server only introduces the two computers. The picture, mouse, keyboard, clipboard and files then travel between them over WebRTC, encrypted with DTLS-SRTP, and never through the server.

When a network blocks direct connections (some offices, some mobile carriers), a TURN relay is needed. Add one under Settings → Connection server. A relay forwards the traffic but cannot read it.

On the computer being controlled, a small helper turns remote input into real input: a Swift program using CGEvent on macOS (`native/mac`), and a PowerShell script with a compiled SendInput wrapper on Windows (`native/windows`). Every decision about who may connect and what reaches the system is made in Electron's main process; the windows themselves run sandboxed. The message protocol is described in [docs/protocol.md](docs/protocol.md).

## Security

- Nobody reaches a computer without either a *yes* on its screen or its unattended password.
- The unattended password is stored only as an scrypt hash. Connecting proves knowledge of it through a one-time challenge bound to both IDs, so the password never crosses the network and a recorded answer cannot be replayed.
- The name in the prompt is whatever the other computer calls itself. Check the ID.
- The connection server relays the WebRTC setup messages, so a malicious server could in theory interfere with that setup. If that matters to you, run your own server (below).

Details and how to report a problem: [SECURITY.md](SECURITY.md).

## Your own connection server

`server/` holds a small PeerJS server. With Docker:

```sh
cd server
docker build -t jangkau-server .
docker run -d --restart unless-stopped -p 9000:9000 jangkau-server
```

Put it behind HTTPS (for example with Caddy or nginx), then on every computer go to Settings → Connection server → *My own server* and enter the host, port 443, path `/jangkau` and key `peerjs`. Both computers have to use the same server. More in [server/README.md](server/README.md).

## Limits of this version

- Windows UAC prompts, the Windows sign-in screen and apps running as administrator cannot be controlled. That needs a Windows service, which is planned.
- On a Mac, Jangkau runs after someone signs in, so the login window cannot be reached.
- Keys are sent as physical keys. For symbols to come out right, both computers should use the same keyboard layout.
- One incoming session at a time.
- No sound, no chat and no file download from the remote computer yet.

## Building from source

Needs Node.js 20 or newer. On macOS also the Xcode command line tools (`xcode-select --install`) for the input helper.

```sh
git clone https://github.com/rawzeens/Jangkau.git
cd Jangkau
npm install
npm run build:helper   # macOS only
npm start
```

| Command | Does |
|---|---|
| `npm test` | Unit tests (password check, key map, input mapping, settings) |
| `npm run test:e2e` | Starts a local PeerJS server and runs the app against itself with fake screen capture and fake input: accept, unattended password, wrong password, view only, decline |
| `npm run dist:mac` | Builds `dist/Jangkau-mac-arm64.dmg` and `dist/Jangkau-mac-x64.dmg` (run on macOS) |
| `npm run dist:win` | Builds `dist/Jangkau-Setup.exe` |
| `npm run dist:linux` | Builds `dist/Jangkau-linux-amd64.deb` and `dist/Jangkau-linux-x64.tar.gz` |
| `npm run icons` | Renders the app and tray icons from `scripts/render-icons.js` |

Pushing a tag such as `v0.1.1` runs `.github/workflows/release.yml`, which builds all three platforms and attaches the files and install scripts to a GitHub release.

## Roadmap

- Windows service for UAC prompts and the sign-in screen
- Sound from the remote computer
- Copying files from the remote computer
- Showing a fingerprint for both sides to compare
- Mouse and keyboard control of Linux computers
- Signed and notarized releases

## Licence

[MIT](LICENSE).
