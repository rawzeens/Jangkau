# Contributing

Bug reports, fixes and features are welcome.

## Getting started

```sh
npm install
npm run build:helper   # macOS only: builds build/helper/jangkau-input
npm start
```

To try a session on one machine, run the end-to-end test or start two copies with different data folders:

```sh
JANGKAU_USER_DATA=/tmp/jangkau-a npm start
JANGKAU_USER_DATA=/tmp/jangkau-b npm start
```

(`JANGKAU_USER_DATA` and the other `JANGKAU_*` variables only work in a source checkout, never in a packaged app.)

## Before opening a pull request

- `npm test` and `npm run test:e2e` pass.
- Anything that changes who may connect, what reaches the operating system, or what leaves the computer comes with a test, and the pull request says what changed.
- New text in the interface uses plain words and says what will happen.

## Where things live

| Path | What |
|---|---|
| `src/main/` | Main process: settings, consent, password check, sessions, input helper, tray |
| `src/preload/` | One small bridge per window type |
| `src/renderer/engine/` | Hidden window that keeps this computer's ID online and streams its screen |
| `src/renderer/session/` | Viewer window |
| `src/renderer/app/` | Main window |
| `src/renderer/consent/`, `banner/` | Incoming-request prompt and the session bar |
| `native/` | Input helpers for macOS (Swift) and Windows (PowerShell + C#) |
| `server/` | Self-hosted connection server |
| `docs/protocol.md` | Messages between the two computers |

## Reporting security problems

See [SECURITY.md](SECURITY.md).
