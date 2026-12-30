"use strict";

// Outgoing sessions ("I am reaching another computer"). One window per remote.
// The unattended password stays in this process: the window only ever sees the
// one-time proof computed from it.

const fs = require("fs");
const os = require("os");
const path = require("path");
const auth = require("./auth");
const clip = require("./clip");
const config = require("./config");
const log = require("./log");
const windows = require("./windows");

const HEX = /^[0-9a-f]+$/;

// One log line for a session that failed or ended. The report comes from the session
// window, so every part is cut down to plain, short text. It carries no network address.
function describeEnd(report) {
  const r = report && typeof report === "object" ? report : {};
  const text = (value, max) => (typeof value === "string" ? value.replace(/[^\x20-\x7e›]/g, " ").slice(0, max) : "");
  const types = (list) => (Array.isArray(list) ? list.slice(0, 4).map((t) => text(t, 8)).join("+") : "") || "none";
  const yes = (value) => (value === true ? "yes" : "no");
  const reason = text(r.reason, 60);
  return (
    `${text(r.title, 60) || "unknown"}${reason ? ` (${reason})` : ""}: ${text(r.text, 120)} ` +
    `[server=${yes(r.online)} answered=${yes(r.answered)} linked=${yes(r.linked)} ice=${text(r.ice, 16) || "none"} ` +
    `local=${types(r.local)} remote=${types(r.remote)} relay-set=${yes(r.relay)}]`
  );
}

class ViewerSessions {
  constructor({ store, test, peerOptions, onChange, onMood, onTestReport }) {
    this.store = store;
    this.test = test || null;
    this.peerOptions = peerOptions;
    this.onChange = onChange || (() => {});
    // What the desktop pet makes of it: "looking", "happy", "sad" or "".
    this.onMood = onMood || (() => {});
    this.onTestReport = onTestReport || (() => {});
    this.sessions = new Map();
    this.clipboard = test && test.fakeClipboard ? test.fakeClipboard.viewer : clip.systemClipboard();
  }

  count() {
    return this.sessions.size;
  }

  windowsList() {
    return [...this.sessions.values()].map((s) => s.win);
  }

  get(webContents) {
    return this.sessions.get(webContents.id) || null;
  }

  open({ id, password }) {
    const targetId = config.normalizeId(id);
    if (!targetId) return { ok: false, error: "Enter the 9-digit ID shown on the other computer." };
    // The automated test reaches its own ID on purpose; people never need to.
    if (targetId === this.store.get().id && !this.test) return { ok: false, error: "That is this computer's own ID." };
    for (const state of this.sessions.values()) {
      if (state.targetId === targetId) {
        state.win.show();
        state.win.focus();
        return { ok: true, reused: true };
      }
    }

    const win = windows.create({
      page: ["session", "session.html"],
      preload: "session.js",
      test: Boolean(this.test),
      width: 1280,
      height: 800,
      minWidth: 640,
      minHeight: 420,
      backgroundColor: "#000000",
      title: config.formatId(targetId),
      // The toolbar shares the title bar, as in the system's Screen Sharing.
      ...(process.platform === "darwin" ? { titleBarStyle: "hiddenInset", trafficLightPosition: { x: 16, y: 19 } } : {})
    });
    const state = {
      win,
      contentsId: win.webContents.id,
      targetId,
      password: typeof password === "string" && password.length ? password : null,
      capture: false,
      connected: false,
      // When the running attempt started; null once it has connected or failed.
      attemptAt: null,
      // Attempts since this window last connected, shown when Try Again fails too.
      attempts: 0,
      clipWatch: null,
      // Keys are passed on one after another, so a paste can wait for the clipboard.
      keys: Promise.resolve(),
      // Copied files named to the page, and those already on the other computer.
      offered: null,
      delivered: ""
    };
    this.sessions.set(win.webContents.id, state);

    win.once("ready-to-show", () => {
      if (!(this.test && this.test.hidden)) win.show();
    });

    // While the remote screen has focus, every key goes to the remote computer.
    // The event is not cancelled here: once a key-down is cancelled, Electron never
    // reports its key-up, and the key would stay pressed on the remote computer.
    // Menu shortcuts (⌘Q, ⌘W, …) are switched off in setCapture instead, and the page
    // itself ignores keys while capturing.
    win.webContents.on("before-input-event", (event, input) => {
      if (!state.capture || !state.connected) return;
      if (input.type !== "keyDown" && input.type !== "keyUp") return;
      if (!input.code) return;
      this.forwardKey(state, input);
    });
    win.on("blur", () => {
      if (!win.isDestroyed()) win.webContents.send("session:blur");
    });
    win.on("enter-full-screen", () => win.webContents.send("session:fullscreen-changed", true));
    win.on("leave-full-screen", () => win.webContents.send("session:fullscreen-changed", false));
    win.on("closed", () => {
      this.stopClipboardWatch(state);
      if (state.attemptAt) {
        log.info(`viewer attempt to ${targetId} cancelled after ${this.seconds(state)} s`);
        this.onMood("");
      }
      state.password = null;
      this.sessions.delete(state.contentsId);
      this.onChange();
    });
    this.onChange();
    return { ok: true };
  }

  seconds(state) {
    return ((Date.now() - state.attemptAt) / 1000).toFixed(1);
  }

  // Asked for once each time the session window loads, so also on Try Again.
  info(webContents) {
    const state = this.get(webContents);
    if (!state) return null;
    state.attemptAt = Date.now();
    state.attempts += 1;
    log.info(`viewer connecting to ${state.targetId}`);
    this.onMood("looking");
    const c = this.store.get();
    return {
      targetId: state.targetId,
      attempt: state.attempts,
      formattedTarget: config.formatId(state.targetId),
      hostPeer: config.peerIdFor(state.targetId),
      hasPassword: Boolean(state.password),
      peer: this.peerOptions(),
      me: { id: c.id, name: config.deviceName(c), platform: process.platform },
      prefs: { quality: c.quality, cmdAsCtrl: c.cmdAsCtrl, shareClipboard: c.shareClipboard },
      test: this.test ? { script: true, retry: Boolean(this.test.retry) && state.attempts === 1, clipboard: Boolean(this.test.clipboard) } : null
    };
  }

  async proof(webContents, challenge, viewerPeer) {
    const state = this.get(webContents);
    if (!state || !state.password) return { ok: false, error: "no-password" };
    const valid =
      challenge &&
      typeof challenge.salt === "string" && challenge.salt.length === 32 && HEX.test(challenge.salt) &&
      typeof challenge.nonce === "string" && challenge.nonce.length === 64 && HEX.test(challenge.nonce) &&
      typeof viewerPeer === "string" && viewerPeer.length <= 100;
    if (!valid) return { ok: false, error: "bad-challenge" };
    const password = state.password;
    state.password = null;
    try {
      const proof = await auth.proofFromPassword(password, challenge, config.peerIdFor(state.targetId), viewerPeer);
      return { ok: true, proof };
    } catch (error) {
      log.warn("could not answer password challenge", error);
      return { ok: false, error: "bad-challenge" };
    }
  }

  connected(webContents, host) {
    const state = this.get(webContents);
    if (!state) return;
    state.connected = true;
    state.attemptAt = null;
    state.attempts = 0;
    this.onMood("happy");
    const name = String((host && host.name) || "").replace(/[\u0000-\u001f\u007f‪-‮⁦-⁩]/g, "").slice(0, 48);
    if (!this.test) this.store.addRecent({ id: state.targetId, name });
    state.win.setTitle(`${name || "Remote computer"} · ${config.formatId(state.targetId)} · Jangkau`);
    this.startClipboardWatch(state);
    log.info(`viewer connected to ${state.targetId} (${name})`);
    this.onChange();
  }

  disconnected(webContents, report) {
    const state = this.get(webContents);
    if (!state) return;
    if (state.attemptAt) {
      log.warn(`viewer could not connect to ${state.targetId} after ${this.seconds(state)} s: ${describeEnd(report)}`);
      this.onMood("sad");
    } else if (state.connected) log.info(`viewer session with ${state.targetId} ended: ${describeEnd(report)}`);
    state.attemptAt = null;
    state.connected = false;
    state.capture = false;
    if (!webContents.isDestroyed()) webContents.setIgnoreMenuShortcuts(false);
    this.stopClipboardWatch(state);
  }

  setCapture(webContents, on) {
    const state = this.get(webContents);
    if (!state) return;
    state.capture = Boolean(on);
    webContents.setIgnoreMenuShortcuts(state.capture);
  }

  // Test only: real key presses through the window, as a keyboard would send them.
  async testKeys(webContents) {
    if (!this.test) return false;
    const wait = () => new Promise((resolve) => setTimeout(resolve, 60));
    for (const keyCode of ["Enter", "a"]) {
      webContents.sendInputEvent({ type: "keyDown", keyCode });
      webContents.sendInputEvent({ type: "char", keyCode });
      await wait();
      webContents.sendInputEvent({ type: "keyUp", keyCode });
      await wait();
    }
    // Shift goes down and its key-up is lost (focus left in the middle of a shortcut,
    // say). The next key arrives without Shift, which must let go of it remotely.
    webContents.sendInputEvent({ type: "keyDown", keyCode: "Shift", modifiers: ["shift"] });
    await wait();
    webContents.sendInputEvent({ type: "keyDown", keyCode: "b" });
    webContents.sendInputEvent({ type: "char", keyCode: "b" });
    await wait();
    webContents.sendInputEvent({ type: "keyUp", keyCode: "b" });
    await wait();
    return true;
  }

  // Test only: a real mouse press through the window whose release never arrives
  // (it happened in another app, say). The next move, with no button down, must let
  // go of it on the other computer before it moves anything there.
  async testMouse(webContents, x, y) {
    if (!this.test || !Number.isFinite(x) || !Number.isFinite(y)) return false;
    const wait = () => new Promise((resolve) => setTimeout(resolve, 80));
    webContents.sendInputEvent({ type: "mouseMove", x, y });
    await wait();
    webContents.sendInputEvent({ type: "mouseDown", x, y, button: "left", clickCount: 1 });
    await wait();
    webContents.sendInputEvent({ type: "mouseMove", x: x + 30, y: y + 15, modifiers: ["leftButtonDown"] });
    await wait();
    webContents.sendInputEvent({ type: "mouseMove", x: x + 60, y: y + 30 });
    await wait();
    return true;
  }

  // Test only: two quick clicks (a double-click), a pause, then one more click. Counted
  // in the viewer, they must reach the other computer as 1, 2, then 1 again.
  async testClicks(webContents, x, y) {
    if (!this.test || !Number.isFinite(x) || !Number.isFinite(y)) return false;
    const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const click = async () => {
      webContents.sendInputEvent({ type: "mouseDown", x, y, button: "left", clickCount: 1 });
      await pause(40);
      webContents.sendInputEvent({ type: "mouseUp", x, y, button: "left", clickCount: 1 });
    };
    await click();
    await pause(150);
    await click();
    await pause(700);
    await click();
    await pause(100);
    return true;
  }

  forwardKey(state, input) {
    const key = {
      code: input.code,
      down: input.type === "keyDown",
      repeat: Boolean(input.isAutoRepeat),
      // Which modifiers this system says are down right now; the page uses it to
      // let go of a modifier whose key-up was lost.
      mods: { shift: Boolean(input.shift), ctrl: Boolean(input.control), alt: Boolean(input.alt), meta: Boolean(input.meta) }
    };
    const paste = key.down && !key.repeat && key.code === "KeyV" && (key.mods.ctrl || key.mods.meta) && !key.mods.alt;
    state.keys = state.keys
      .then(async () => {
        // What was copied just before pasting has to get there first.
        if (paste && state.clipWatch && this.store.get().shareClipboard) {
          await state.clipWatch.check();
          await this.offerFiles(state, key);
        }
        if (!state.win.isDestroyed()) state.win.webContents.send("session:key", key);
      })
      .catch((error) => log.warn("could not pass on a key", error));
  }

  // Copied files are sent only when pasted, never just because they were copied.
  async offerFiles(state, key) {
    const content = await this.clipboard.read();
    if (!content || content.kind !== "files") return;
    const signature = clip.signature(content);
    if (signature === state.delivered) return;
    const files = clip.sendableFiles(content.paths);
    state.offered = { signature, files };
    key.files = files.map((file) => ({ name: path.basename(file.path), size: file.size }));
  }

  // One piece of a copied file, for the page to send. It names no paths itself.
  async readClipFile(webContents, index, offset, length) {
    const state = this.get(webContents);
    const file = state && state.offered && state.offered.files[index];
    if (!file || !this.store.get().shareClipboard) return null;
    if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(length) || length <= 0 || length > 1024 * 1024) return null;
    const handle = await fs.promises.open(file.path, "r");
    try {
      const buffer = Buffer.alloc(length);
      const { bytesRead } = await handle.read(buffer, 0, length, offset);
      return buffer.subarray(0, bytesRead);
    } finally {
      await handle.close();
    }
  }

  clipFilesDelivered(webContents) {
    const state = this.get(webContents);
    if (state && state.offered) state.delivered = state.offered.signature;
  }

  // Test only: copy something on either side, look at it, or press Ctrl+V.
  async testClipboard(webContents, action, side, content) {
    if (!this.test) return null;
    if (action === "paste") {
      for (const type of ["keyDown", "keyUp"]) {
        webContents.sendInputEvent({ type, keyCode: "v", modifiers: ["control"] });
        await new Promise((resolve) => setTimeout(resolve, 80));
      }
      return true;
    }
    const target = this.test.fakeClipboard[side === "host" ? "host" : "viewer"];
    if (action === "get") {
      const now = await target.read();
      if (!now) return null;
      if (now.kind === "text") return now;
      if (now.kind === "image") return { kind: "image", bytes: [...now.png] };
      return { kind: "files", files: now.paths.map((file) => ({ path: file, text: fs.readFileSync(file, "utf8") })) };
    }
    if (content.kind === "image") return target.write({ kind: "image", png: Buffer.from(content.bytes) });
    if (content.kind === "text") return target.write(content);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jangkau-copied-"));
    const paths = content.files.map(({ name, text }) => {
      fs.writeFileSync(path.join(dir, name), text);
      return path.join(dir, name);
    });
    return target.write({ kind: "files", paths });
  }

  startClipboardWatch(state) {
    this.stopClipboardWatch(state);
    state.clipWatch = clip.watchClipboard(
      this.clipboard,
      (content) => {
        if (!state.connected || !this.store.get().shareClipboard || state.win.isDestroyed()) return;
        if (content.kind === "files") return;
        state.win.webContents.send("session:clip", content.kind === "text" ? content.text : content.png);
      },
      { sendCurrent: true, onError: (error) => log.warn("clipboard", error) }
    );
  }

  stopClipboardWatch(state) {
    if (state.clipWatch) state.clipWatch.stop();
    state.clipWatch = null;
  }

  // Text or a picture copied on the other computer.
  clipIn(webContents, data) {
    const state = this.get(webContents);
    if (!state || !state.connected || !state.clipWatch || !this.store.get().shareClipboard) return;
    if (typeof data === "string") {
      if (data.length <= clip.MAX_TEXT_CHARS) state.clipWatch.write({ kind: "text", text: data });
    } else if (data instanceof Uint8Array && data.byteLength && data.byteLength <= clip.MAX_IMAGE_BYTES) {
      state.clipWatch.write({ kind: "image", png: Buffer.from(data) });
    }
  }

  toggleFullScreen(webContents) {
    const state = this.get(webContents);
    if (!state) return false;
    const next = !state.win.isFullScreen();
    state.win.setFullScreen(next);
    return next;
  }

  close(webContents) {
    const state = this.get(webContents);
    if (state && !state.win.isDestroyed()) state.win.close();
  }

  register(ipcMain) {
    const guard = (handler) => (event, ...args) => (this.get(event.sender) ? handler(event, ...args) : null);
    ipcMain.handle("session:info", guard((event) => this.info(event.sender)));
    ipcMain.handle("session:auth-proof", guard((event, challenge, viewerPeer) => this.proof(event.sender, challenge, viewerPeer)));
    ipcMain.on("session:connected", guard((event, host) => this.connected(event.sender, host)));
    ipcMain.on("session:disconnected", guard((event, report) => this.disconnected(event.sender, report)));
    ipcMain.on("session:capture", guard((event, on) => this.setCapture(event.sender, on)));
    ipcMain.on("session:clip-in", guard((event, data) => this.clipIn(event.sender, data)));
    ipcMain.handle("session:clip-file", guard((event, index, offset, length) => this.readClipFile(event.sender, index, offset, length)));
    ipcMain.on("session:clip-delivered", guard((event) => this.clipFilesDelivered(event.sender)));
    ipcMain.handle("session:fullscreen", guard((event) => this.toggleFullScreen(event.sender)));
    ipcMain.on("session:close", guard((event) => this.close(event.sender)));
    ipcMain.on(
      "session:prefs",
      guard((event, prefs) => {
        const patch = {};
        if (prefs && ["low", "balanced", "sharp"].includes(prefs.quality)) patch.quality = prefs.quality;
        if (prefs && typeof prefs.cmdAsCtrl === "boolean") patch.cmdAsCtrl = prefs.cmdAsCtrl;
        if (Object.keys(patch).length) this.store.update(patch);
      })
    );
    ipcMain.handle("session:test-clipboard", guard((event, action, side, content) => this.testClipboard(event.sender, action, side, content)));
    ipcMain.handle("session:test-keys", guard((event) => this.testKeys(event.sender)));
    ipcMain.handle("session:test-mouse", guard((event, x, y) => this.testMouse(event.sender, Number(x), Number(y))));
    ipcMain.handle("session:test-clicks", guard((event, x, y) => this.testClicks(event.sender, Number(x), Number(y))));
    ipcMain.on(
      "session:test-report",
      guard((event, report) => {
        if (this.test) this.onTestReport(this.get(event.sender), report);
      })
    );
  }
}

module.exports = { ViewerSessions };
