# Security

Jangkau gives another person your screen and, if you allow it, your mouse and keyboard. These are the rules it follows and the places where it is still weak.

## What protects a computer

- **Consent or password.** An incoming request either shows a prompt on the computer being reached (*Allow control*, *View only*, *Decline*; no answer within 30 seconds declines) or has to answer an unattended-password challenge. There is no third way in.
- **Always visible.** While a session runs, the computer being reached shows a bar at the top of every screen, including over full-screen apps, with *Stop control* and *End session*. The tray icon changes as well. Unattended sessions show the same bar.
- **One at a time.** While a session runs or a prompt is open, other requests are refused. A declined computer has to wait 20 seconds before it can ask again.
- **Password handling.** The password is stored as an scrypt key (N=16384, r=8, p=1, 16-byte salt). To connect, the viewer answers a fresh 32-byte challenge with HMAC-SHA256 over the challenge and both peer IDs. The password is never sent, an answer cannot be reused, and five wrong answers within 10 minutes lock unattended access for the rest of that window. Inside the viewer's app the password stays in the main process and is cleared after one use.
- **Input only with control.** Mouse and keyboard events, clipboard text and files are accepted only while the person at the computer allows control. The main process checks this for every event; the windows that handle the network run sandboxed with no Node.js access.
- **Received files** go to one folder (`Downloads/Jangkau` by default) under a cleaned file name, never overwrite an existing file, are capped at the size announced in advance (4 GB at most), and are deleted if the transfer stops early.
- **Encryption.** Picture, input, clipboard and files travel over WebRTC (DTLS-SRTP). TURN relays forward that traffic without being able to read it.

## Known weaknesses

- **The connection server sees who connects to whom** and relays the WebRTC setup. A malicious server could try to place itself in the middle of that setup. Run your own server (`server/`) if this matters to you. Comparing a fingerprint on both screens is planned.
- **Names can lie.** The name in the prompt is chosen by the other computer. The 9-digit ID next to it is the part to check.
- **IDs are not secrets.** Anyone who learns an ID can send requests to it. They still need a *yes* or the password. Settings → *Get a new ID* retires the old one.
- **Unsigned builds.** Until releases are signed, verify you downloaded them from this repository.
- **Clipboard.** With control on and clipboard sharing enabled, text copied on either computer reaches the other one. Text copied before the session started is not sent from the computer being reached.

## Reporting a problem

Please do not open a public issue for something that lets a person in without consent or the password. Use GitHub's private vulnerability reporting on this repository (Security → *Report a vulnerability*) and include the steps to reproduce it and the versions on both computers.
