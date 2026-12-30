# Protocol

Version 1. Two computers talk over one PeerJS data connection (reliable, ordered, binary serialization) plus one PeerJS media call for the picture.

Both sides rewrite the video part of the media call's offer and answer (`tuneVideoSdp` in `src/renderer/shared/protocol.js`): H.264 goes first, so the hardware encoder and decoder are used where there is one, with VP8, VP9 and AV1 left as fallback; and every video codec gets `x-google-start-bitrate` (600 kbit/s for Low bandwidth, 3000 for Balanced and Sharp), so the picture is sharp from the first second. The host sends with `degradationPreference: "balanced"`, so a short network or processor gives up some sharpness before it drops frames. The viewer sets `playoutDelayHint` and `jitterBufferTarget` to 0, so frames are shown as soon as they are decoded.

## Names

- A computer's **ID** is 9 digits. On the connection server it registers as `jangkau-<ID>`.
- A viewer registers under a random PeerJS ID for each session window.

## Opening a session

1. The viewer opens a data connection to `jangkau-<ID>` with metadata `{ app: "jangkau", v: 1 }`. The host closes anything else, and closes connections that send no `hello` within 15 seconds.
2. Viewer → host:
   `{ t: "hello", v: 1, name, from, platform, auth: "ask" | "password" }`
   `from` is the viewer's own ID (informational), `platform` is `darwin`, `win32` or `linux`.
3. The host answers with one of:
   - `{ t: "challenge", salt, nonce, N, r, p }`: unattended access is set and the viewer asked for it. The viewer replies `{ t: "proof", proof }` where `proof = HMAC-SHA256(scrypt(password, salt, N, r, p, 32), "jangkau-auth-v1|" + nonce + "|" + hostPeerId + "|" + viewerPeerId)` as hex.
   - `{ t: "waiting", note }`: the person at the host is being asked. `note: "no-password-set"` means the viewer offered a password but the host has none.
   - `{ t: "denied", reason }` with `busy`, `declined`, `timeout`, `bad-password`, `locked`, `version`, `cancelled` or `bad-request`, after which the host closes the connection.
4. On success the host sends
   `{ t: "accepted", control, displays: [{ id, label, primary, width, height }], displayId, hostName, hostId, platform, clipboard, warnings, features }`
   and then calls the viewer with the screen stream (metadata `{ app: "jangkau", sessionId }`). `warnings` may contain `screen-permission`, `input-permission` and `input-unavailable`. `features` lists what the host understands beyond the base protocol: `pong` (it answers `ping`) and `clicks` (it takes `n` with presses). Older hosts send no `features`.

## During a session

Viewer → host:

| Message | Meaning |
|---|---|
| `{ t: "in", a: "move", x, y, bs }` | Pointer position, `x` and `y` from 0 to 1 across the shown display. `bs` is the buttons really held on the viewer (1 left, 2 right, 4 middle): the host lets go of any button it pressed that is not in it |
| `{ t: "in", a: "down" \| "up", b, n, x, y }` | Button 0 left, 1 middle, 2 right. `n` is the click count (2 for the second press of a double-click), counted on the viewer with its own clock (500 ms, 5 px), so presses bunched together by a slow network are not taken as a double-click |
| `{ t: "ping", i }` | Sent once a second when the host lists `pong`. It travels with the input, so its answer shows whether clicks and keys get through |
| `{ t: "in", a: "wheel", dx, dy }` | Scroll in CSS pixels, positive is right/down |
| `{ t: "in", a: "key", code, down }` | `code` is a `KeyboardEvent.code` (physical key) |
| `{ t: "display", id }` | Show another display |
| `{ t: "quality", preset }` | `low`, `balanced` or `sharp` |
| `{ t: "clip", text }` | Clipboard text, at most 1 MiB |
| `{ t: "clip", image }` | A copied picture as PNG bytes, at most 25 MiB; only to hosts that list `clip-image` |
| `{ t: "clip-files", fids }` | Put files already sent in this session on the host's clipboard, answered by `clip-files-ready`; only to hosts that list `clip-files` |
| `{ t: "file-begin", fid, name, size }` | Announce a file; wait for `file-ready` |
| `{ t: "file-chunk", fid, data }` | Up to 64 KiB of the file as an ArrayBuffer |
| `{ t: "file-end", fid }` / `{ t: "file-abort", fid }` | Finish or drop the file |
| `{ t: "bye" }` | End the session |

Host → viewer:

| Message | Meaning |
|---|---|
| `{ t: "control", enabled }` | The person at the host switched control off |
| `{ t: "display", displayId, quality }` | The picture now shows this display at this quality |
| `{ t: "displays", displays, displayId }` | Displays were added, removed or changed |
| `{ t: "warnings", warnings }` | The host's warnings changed during the session, for example Accessibility was allowed after the viewer connected. Same values as in `accepted`; an empty list means everything is allowed. The host checks every 2 seconds |
| `{ t: "clip", text }` or `{ t: "clip", image }` | Clipboard text, or a copied picture as PNG bytes |
| `{ t: "clip-files-ready", ok }` | Whether the sent files are now on the clipboard |
| `{ t: "file-ready", fid, name }` / `{ t: "file-done", fid, name }` / `{ t: "file-error", fid, reason }` | File transfer progress |
| `{ t: "error", reason }` | `capture-failed` or `switch-failed` |
| `{ t: "bye", reason }` | The host ended the session |
| `{ t: "pong", i }` | Answer to `ping`. The viewer shows the round trip as the input delay; no answer for 2.5 s marks input as stuck |
| `{ t: "stats", codec, encoder, hardware, limit, fps, width, height, kbps, availableKbps, encodeMs }` | Every 2 seconds: what the video encoder is doing. `limit` is WebRTC's `qualityLimitationReason` (`none`, `bandwidth`, `cpu`, `other`). Viewers that don't know this message ignore it |

Input, clipboard and file messages are ignored unless control is on. The host's main process checks this again before anything reaches the operating system.

## Input helper

The main process turns `in` messages into lines for the platform helper:

```
M x y        move           D b x y / U b x y   button down / up
W dx dy      scroll         K code down [ext]   key (Windows adds the extended-key flag)
R            release everything this helper pressed
```

macOS coordinates are global display points, Windows coordinates are physical pixels.
