# Installing Jangkau on a Mac

Follow these steps on every Mac that should use Jangkau. Steps 1 to 4 are the same for all of them. Step 5 is needed only on a Mac that other computers will see or control.

Jangkau needs **macOS 13 Ventura or newer**.

## 1. Pick the right file

Open the Apple menu → **About This Mac**.

| It shows | Download |
|---|---|
| **Chip**: Apple M1, M2, M3, M4 or later | `Jangkau-mac-arm64.dmg` |
| **Processor**: Intel | `Jangkau-mac-x64.dmg` |

## 2. Download and install

The repository is private for now, so the short `curl` command in the README does not work yet. Use one of these two ways.

### Way A: Terminal with the GitHub CLI (recommended)

This picks the right file, installs it, skips the "cannot be opened" warning in step 3 and opens Jangkau. It only needs doing once per Mac.

1. Install the GitHub CLI. With [Homebrew](https://brew.sh): `brew install gh`. Without Homebrew, download the macOS installer from [cli.github.com](https://cli.github.com).
2. Sign in with the GitHub account that can see the repository:

   ```sh
   gh auth login
   ```

   Choose *GitHub.com*, then *HTTPS*, then *Login with a web browser*, and follow the prompts.
3. Install Jangkau:

   ```sh
   gh release download --repo rawzeens/Jangkau --pattern install.sh --output - | bash
   ```

Jangkau is now in Applications and open. Go to **step 4**.

### Way B: Browser

1. Sign in to GitHub in the browser with the account that can see the repository.
2. Open <https://github.com/rawzeens/Jangkau/releases/latest>, scroll to **Assets** and download the DMG you picked in step 1.
3. Open the DMG from Downloads. In the window that appears, drag **Jangkau** onto **Applications**.
4. Eject the DMG (the ⏏ next to "Jangkau" in the Finder sidebar) and delete it from Downloads.
5. Do **step 3** below before opening the app.

## 3. First open (browser download only)

The app is not signed with an Apple Developer ID yet, so macOS blocks it the first time.

1. Open **Applications** and double-click **Jangkau**. macOS says *"Jangkau" Not Opened* or *Apple could not verify "Jangkau"…*. Click **Done**, not *Move to Trash*.
2. Open System Settings → **Privacy & Security**. Scroll down to **Security**. Next to *"Jangkau" was blocked to protect your Mac*, click **Open Anyway**, then enter your Mac password.
3. Click **Open Anyway** in the box that follows.

If macOS instead says *"Jangkau" is damaged and can't be opened*, or there is no *Open Anyway* button, run this in Terminal, then open Jangkau normally:

```sh
xattr -dr com.apple.quarantine /Applications/Jangkau.app
```

## 4. Check it is online

The Jangkau window shows a 9-digit ID under **This computer** and **Ready for connections** with a green square. If it keeps saying it is connecting, check the internet connection.

Closing the window does not quit Jangkau. It keeps running in the menu bar so the Mac stays reachable. To quit, click the Jangkau icon in the menu bar → **Quit Jangkau**.

## 5. Allow Screen Recording and Accessibility

This step is needed only on a Mac that other computers will **see or control**. A Mac that only reaches other computers can skip it.

The Jangkau window has a **macOS permissions** section with two rows.

1. Next to **Screen Recording**, click **Allow**. If macOS asks, click *Open System Settings*. In System Settings → Privacy & Security → **Screen & System Audio Recording** (called *Screen Recording* on macOS 13 and 14), switch **Jangkau** on. If Jangkau is not in the list, click **+**, pick Jangkau from Applications and switch it on.
2. macOS offers **Quit & Reopen**. Click it. If it doesn't offer it, quit Jangkau from the menu bar icon and open it again. Screen Recording only takes effect after a restart.
3. Next to **Accessibility**, click **Allow**. In System Settings → Privacy & Security → **Accessibility**, switch **Jangkau** on. No restart is needed.
4. Back in the Jangkau window, both rows should say **Allowed**.

Without Screen Recording the other side gets "Screen not shared". Without Accessibility the other side sees the screen, but the mouse and keyboard do nothing.

## 6. Try a session

You need two computers with Jangkau, called *A* (to be reached) and *B* (the viewer).

1. On A, note the ID.
2. On B, type A's ID under **Reach another computer** and click **Connect**.
3. On A, a prompt appears: **Allow control**, **View only** or **Decline**. It declines by itself after 30 seconds.
4. On B, A's screen appears. Click the picture to send B's mouse and keyboard to A. A shows a bar at the top of the screen with **End session**.

**Unattended access**, for your own computers: on A, click **Set password** under *Unattended access*. On B, click **Use an unattended password** before **Connect** and enter it. No prompt appears on A.

## 7. Keep a Mac reachable

- In Jangkau's **Settings**, tick **Start Jangkau when I sign in**.
- Jangkau keeps the Mac and its screen awake while a session is running. A Mac that is already asleep cannot be reached, though. For a Mac you want to reach at any time:
  - **Desktop Mac:** System Settings → **Energy**: turn on *Prevent automatic sleeping when the display is off*.
  - **MacBook:** System Settings → **Battery** → **Options**: turn on *Prevent automatic sleeping on power adapter when the display is off*, and keep it plugged in with the lid open.
- Jangkau starts after someone signs in. The macOS login window after a restart cannot be reached.

## Updating

Install the new version the same way as the first time: the `gh … | bash` command in step 2, or the DMG.

macOS forgets Screen Recording and Accessibility after every update, because the app is not signed with an Apple Developer ID. System Settings may still show the switch on, but macOS ignores it. Jangkau's window will say *Not allowed* again, or the other side gets "Screen not shared".

The install script clears the old switches for you. After a DMG update, clear them yourself in Terminal:

```sh
tccutil reset ScreenCapture io.github.rawzeens.jangkau
tccutil reset Accessibility io.github.rawzeens.jangkau
```

Then repeat **step 5**.

## Troubleshooting

| What you see | Why | Fix |
|---|---|---|
| Viewer: **Screen not shared** | Screen Recording is off on the other Mac, Jangkau was not reopened after switching it on, or the Mac was updated | Step 5 on the other Mac; after an update, first run the two `tccutil` lines from *Updating* |
| Viewer sees the screen, but mouse and keyboard do nothing | Accessibility is off on the other Mac | Step 5, Accessibility |
| Viewer: **ID not reachable** | Jangkau is not running, is offline, or the Mac is asleep | On the other Mac, check step 4 and step 7 |
| Viewer: **No answer** or *Nobody answered* | Nobody clicked the prompt within 30 seconds, or Jangkau there quit | Try again with someone at the other Mac, or use unattended access |
| Works on the same Wi-Fi but not between different networks | The network blocks direct connections | Add a TURN relay in Settings → **Connection server** → **TURN relay** on both computers |
| *"Jangkau" is damaged and can't be opened* | The download still carries the browser's download flag | The `xattr` command in step 3 |
| Typed symbols come out wrong | The two computers use different keyboard layouts | Use the same layout on both |

Logs are in `~/Library/Application Support/Jangkau/logs/`. Include the newest file when you report a problem.

## Uninstall

1. Quit Jangkau from the menu bar icon → **Quit Jangkau**.
2. Delete **Jangkau** from Applications.
3. Remove its settings, logs and permissions in Terminal:

   ```sh
   rm -rf ~/Library/Application\ Support/Jangkau
   tccutil reset ScreenCapture io.github.rawzeens.jangkau
   tccutil reset Accessibility io.github.rawzeens.jangkau
   ```
