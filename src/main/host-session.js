"use strict";

// Incoming sessions ("someone wants to reach this computer").
// The hidden engine window talks WebRTC; every decision is made here in the main
// process: who may connect, whether they may control, and what reaches the OS.

const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { Notification, app, powerSaveBlocker, screen, shell } = require("electron");
const auth = require("./auth");
const capture = require("./capture");
const clip = require("./clip");
const config = require("./config");
const log = require("./log");
const permissions = require("./permissions");
const { CHECK_MS: WARNINGS_CHECK_MS, sameWarnings, sessionWarnings } = require("./session-warnings");
const windows = require("./windows");

const CONSENT_TIMEOUT_MS = 30000;
const DECLINE_COOLDOWN_MS = 20000;
const PENDING_TTL_MS = 2 * 60 * 1000;
const MAX_FILE_BYTES = 4 * 1024 ** 3;
const MAX_OPEN_FILES = 4;
const CONN_ID = /^[A-Za-z0-9_-]{1,64}$/;
const PEER_ID = /^[A-Za-z0-9_-]{1,100}$/;
const FILE_ID = /^[A-Za-z0-9_-]{1,40}$/;

function cleanName(value) {
  // Drop control characters and Unicode direction overrides so a name cannot disguise itself.
  const name = String(value || "")
    .replace(/[\u0000-\u001f\u007f‪-‮⁦-⁩]/g, "")
    .trim()
    .slice(0, 48);
  return name || "Unknown computer";
}

function safeFileName(value) {
  let name = path.basename(String(value || "")).replace(/[<>:"/\\|?*\u0000-\u001f‪-‮]/g, "_");
  name = name.replace(/^[.\s]+|[.\s]+$/g, "").slice(0, 180);
  if (!name || /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(name)) name = `file-${Date.now()}`;
  return name;
}

function uniquePath(dir, name) {
  const ext = path.extname(name);
  const base = name.slice(0, name.length - ext.length);
  let candidate = path.join(dir, name);
  for (let n = 1; fs.existsSync(candidate); n += 1) candidate = path.join(dir, `${base} (${n})${ext}`);
  return candidate;
}

class HostSessions {
  constructor({ store, injector, test, onChange, shot }) {
    this.store = store;
    this.injector = injector;
    this.test = test || null;
    this.onChange = onChange || (() => {});
    this.shot = shot || (async () => {});
    this.engine = null;
    this.pending = new Map();
    this.declined = new Map();
    this.limiter = new auth.AttemptLimiter();
    this.active = null;
    this.consent = null;
    this.banner = null;
    this.clipboard = test && test.fakeClipboard ? test.fakeClipboard.host : clip.systemClipboard();
    this.clipWatch = null;
    // Set while a clipboard write is under way; input waits for it, so a paste
    // never arrives before what it is meant to paste.
    this.gate = null;
    this.warningsTimer = null;
    this.stats = { sessionsStarted: 0, filesReceived: [] };
    this.onDisplaysChanged = () => this.refreshDisplays();
  }

  setEngine(webContents) {
    this.engine = webContents;
  }

  send(channel, ...args) {
    if (this.engine && !this.engine.isDestroyed()) this.engine.send(channel, ...args);
  }

  hostPeer() {
    return config.peerIdFor(this.store.get().id);
  }

  publicState() {
    if (!this.active) return null;
    const { viewerName, viewerId, control, via, startedAt } = this.active;
    return { viewerName, viewerId, formattedViewerId: config.formatId(viewerId), control, via, startedAt };
  }

  deny(reason) {
    return { next: "deny", reason };
  }

  prune(now = Date.now()) {
    for (const [connId, request] of this.pending) {
      if (now - request.createdAt > PENDING_TTL_MS) this.pending.delete(connId);
    }
    for (const [peer, until] of this.declined) {
      if (until <= now) this.declined.delete(peer);
    }
  }

  // Step 1: a viewer said hello. Decide whether it gets a password challenge,
  // goes to the on-screen prompt, or is turned away.
  hello(connId, info) {
    if (!CONN_ID.test(String(connId)) || !info || typeof info !== "object") return this.deny("bad-request");
    const viewerPeer = typeof info.viewerPeer === "string" && PEER_ID.test(info.viewerPeer) ? info.viewerPeer : null;
    if (!viewerPeer) return this.deny("bad-request");
    this.prune();
    if (this.active || this.consent) return this.deny("busy");
    if (this.declined.has(viewerPeer)) return this.deny("declined");
    if (this.pending.size >= 20) return this.deny("busy");

    const request = {
      name: cleanName(info.name),
      from: config.ID_PATTERN.test(String(info.from)) ? String(info.from) : "",
      platform: ["darwin", "win32", "linux"].includes(info.platform) ? info.platform : "unknown",
      viewerPeer,
      createdAt: Date.now()
    };

    const verifier = this.store.get().unattended;
    if (info.auth === "password" && verifier) {
      if (this.limiter.locked()) return this.deny("locked");
      const nonce = auth.newNonce();
      this.pending.set(connId, { ...request, stage: "challenge", nonce });
      return { next: "challenge", challenge: { salt: verifier.salt, nonce, N: verifier.N, r: verifier.r, p: verifier.p } };
    }
    this.pending.set(connId, { ...request, stage: "consent" });
    return { next: "consent", note: info.auth === "password" ? "no-password-set" : undefined };
  }

  // Step 2a: unattended access. Right answer = control without a prompt.
  async proof(connId, proof) {
    const request = this.pending.get(connId);
    if (!request || request.stage !== "challenge") return this.deny("bad-request");
    this.pending.delete(connId);
    if (this.active || this.consent) return this.deny("busy");
    if (this.limiter.locked()) return this.deny("locked");
    const verifier = this.store.get().unattended;
    if (!auth.verifyProof(verifier, request.nonce, this.hostPeer(), request.viewerPeer, proof)) {
      this.limiter.fail();
      log.warn(`wrong unattended password from ${request.name} (${request.from || request.viewerPeer})`);
      return this.deny(this.limiter.locked() ? "locked" : "bad-password");
    }
    this.limiter.reset();
    return { next: "accept", session: await this.start(connId, request, { control: true, via: "password" }) };
  }

  // Step 2b: ask the person sitting at this computer.
  async askConsent(connId) {
    const request = this.pending.get(connId);
    if (!request || request.stage !== "consent") return this.deny("bad-request");
    if (this.active || this.consent) return this.deny("busy");
    const choice = await this.showConsent(connId, request);
    this.pending.delete(connId);
    if (choice === "cancelled") return this.deny("cancelled");
    if (choice !== "control" && choice !== "view") {
      this.declined.set(request.viewerPeer, Date.now() + DECLINE_COOLDOWN_MS);
      return this.deny(choice === "timeout" ? "timeout" : "declined");
    }
    if (this.active) return this.deny("busy");
    return { next: "accept", session: await this.start(connId, request, { control: choice === "control", via: "consent" }) };
  }

  cancel(connId) {
    this.pending.delete(connId);
    if (this.consent && this.consent.connId === connId) this.finishConsent("cancelled");
    if (this.active && this.active.connId === connId) this.end(this.active.sessionId, "viewer left");
  }

  showConsent(connId, request) {
    return new Promise((resolve) => {
      const payload = {
        name: request.name,
        formattedId: config.formatId(request.from),
        platform: request.platform,
        timeoutMs: CONSENT_TIMEOUT_MS
      };
      const hidden = Boolean(this.test && this.test.hidden);
      const win = windows.create({
        page: ["consent", "consent.html"],
        preload: "consent.js",
        test: Boolean(this.test),
        // Shaped like a macOS alert: icon, title, stacked buttons.
        width: 300,
        height: 330,
        frame: false,
        resizable: false,
        minimizable: false,
        maximizable: false,
        fullscreenable: false,
        alwaysOnTop: true,
        ...windows.glass("#f6f6f8"),
        title: "Jangkau: connection request"
      });
      win.setAlwaysOnTop(true, "screen-saver");
      const timer = setTimeout(() => this.finishConsent("timeout"), CONSENT_TIMEOUT_MS + 1000);
      this.consent = { connId, win, payload, resolve, timer };
      win.on("closed", () => {
        if (this.consent && this.consent.win === win) this.finishConsent("deny");
      });
      win.once("ready-to-show", async () => {
        if (!hidden) {
          // With the Dock icon hidden the app is in the background; pull the prompt forward.
          if (process.platform === "darwin") app.focus({ steal: true });
          win.show();
          win.focus();
        }
        if (this.test) {
          await new Promise((r) => setTimeout(r, 400));
          await this.shot(win, "consent");
          this.finishConsent(this.test.autoAccept || "control");
        }
      });
      this.onChange();
    });
  }

  finishConsent(choice) {
    const consent = this.consent;
    if (!consent) return;
    this.consent = null;
    clearTimeout(consent.timer);
    if (!consent.win.isDestroyed()) {
      consent.win.removeAllListeners("closed");
      consent.win.close();
    }
    consent.resolve(choice);
    this.onChange();
  }

  consentPayload(webContents) {
    if (!this.consent || this.consent.win.webContents !== webContents) return null;
    return this.consent.payload;
  }

  decide(webContents, choice) {
    if (!this.consent || this.consent.win.webContents !== webContents) return false;
    this.finishConsent(["control", "view", "deny", "timeout"].includes(choice) ? choice : "deny");
    return true;
  }

  async start(connId, request, { control, via }) {
    const displays = this.test && this.test.fakeCapture ? capture.fakeDisplays() : await capture.listDisplays();
    const primary = displays.find((d) => d.primary) || displays[0];
    const sessionId = crypto.randomUUID();
    this.active = {
      sessionId,
      connId,
      viewerName: request.name,
      viewerId: request.from,
      viewerPeer: request.viewerPeer,
      control,
      via,
      startedAt: Date.now(),
      displays,
      displayId: primary ? primary.id : null,
      files: new Map(),
      received: new Map()
    };
    this.stats.sessionsStarted += 1;
    // Someone is looking at this screen: keep it awake until the session ends.
    this.active.awake = powerSaveBlocker.start("prevent-display-sleep");
    if (control) this.injector.start();
    this.startClipboardWatch();
    screen.on("display-added", this.onDisplaysChanged);
    screen.on("display-removed", this.onDisplaysChanged);
    screen.on("display-metrics-changed", this.onDisplaysChanged);
    this.showBanner();
    log.info(`session ${sessionId} started: ${request.name} ${request.from || request.viewerPeer} via ${via}, control=${control}`);
    this.onChange();

    const warnings = this.warnings(control);
    this.active.warnings = warnings;
    this.watchWarnings();

    return {
      sessionId,
      control,
      displays: displays.map(capture.publicDisplay),
      displayId: this.active.displayId,
      hostName: config.deviceName(this.store.get()),
      hostId: this.store.get().id,
      platform: process.platform,
      clipboard: Boolean(this.store.get().shareClipboard && control),
      warnings
    };
  }

  warnings(control) {
    return sessionWarnings({
      perm: permissions.status(),
      control,
      inputSupported: this.injector.supported(),
      fakeCapture: Boolean(this.test && this.test.fakeCapture),
      fakeInput: Boolean(this.test && this.test.fakeInputLog)
    });
  }

  // Permissions are often allowed only after someone has connected, or taken away
  // during a session: keep the viewer's warning (and this Mac's window) current.
  watchWarnings() {
    clearInterval(this.warningsTimer);
    this.warningsTimer = setInterval(() => {
      if (!this.active) return;
      const next = this.warnings(this.active.control);
      if (sameWarnings(next, this.active.warnings)) return;
      const named = (list) => (list.length ? list.join(", ") : "none");
      log.info(`session ${this.active.sessionId}: warnings ${named(this.active.warnings)} -> ${named(next)}`);
      this.active.warnings = next;
      this.send("host:warnings", this.active.sessionId, next);
      this.onChange();
    }, WARNINGS_CHECK_MS);
  }

  isActive(sessionId) {
    return Boolean(this.active && this.active.sessionId === sessionId);
  }

  source(sessionId, displayId) {
    if (!this.isActive(sessionId)) return null;
    const display = this.active.displays.find((d) => d.id === String(displayId)) || this.active.displays.find((d) => d.primary);
    if (!display) return null;
    this.active.displayId = display.id;
    this.injector.releaseAll();
    return { displayId: display.id, sourceId: display.sourceId, width: display.width, height: display.height };
  }

  async refreshDisplays() {
    if (!this.active || (this.test && this.test.fakeCapture)) return;
    try {
      const displays = await capture.listDisplays();
      if (!this.active) return;
      this.active.displays = displays;
      if (!displays.some((d) => d.id === this.active.displayId)) {
        const primary = displays.find((d) => d.primary) || displays[0];
        this.active.displayId = primary ? primary.id : null;
      }
      this.send("host:displays", this.active.sessionId, displays.map(capture.publicDisplay), this.active.displayId);
    } catch (error) {
      log.warn("could not refresh displays", error);
    }
  }

  // Runs now, or after the clipboard write that is still under way.
  afterClipboard(task) {
    const next = this.gate.then(task).catch((error) => log.warn("clipboard", error));
    this.gate = next;
    next.then(() => {
      if (this.gate === next) this.gate = null;
    });
    return next;
  }

  input(sessionId, msg) {
    if (this.gate) this.afterClipboard(() => this.inject(sessionId, msg));
    else this.inject(sessionId, msg);
  }

  inject(sessionId, msg) {
    if (!this.isActive(sessionId) || !this.active.control) return;
    const display = this.active.displays.find((d) => d.id === this.active.displayId);
    if (display) this.injector.handle(msg, display.bounds);
  }

  mayShareClipboard(sessionId) {
    return this.isActive(sessionId) && this.active.control && this.store.get().shareClipboard;
  }

  writeClipboard(content) {
    const watch = this.clipWatch;
    if (!watch) return Promise.resolve();
    if (!this.gate) this.gate = Promise.resolve();
    return this.afterClipboard(() => watch.write(content));
  }

  // Text or a picture copied on the viewer's computer.
  clipIn(sessionId, data) {
    if (!this.mayShareClipboard(sessionId)) return;
    if (typeof data === "string") {
      if (data.length <= clip.MAX_TEXT_CHARS) this.writeClipboard({ kind: "text", text: data });
    } else if (data instanceof Uint8Array && data.byteLength && data.byteLength <= clip.MAX_IMAGE_BYTES) {
      this.writeClipboard({ kind: "image", png: Buffer.from(data) });
    }
  }

  // Files copied on the viewer's computer, already received: put them on the
  // clipboard here. Only files this session sent can be named.
  async clipFiles(sessionId, fids) {
    if (!this.mayShareClipboard(sessionId) || !Array.isArray(fids)) return { ok: false };
    const paths = fids.slice(0, clip.MAX_FILES).map((fid) => this.active.received.get(String(fid))).filter(Boolean);
    if (!paths.length) return { ok: false };
    await this.writeClipboard({ kind: "files", paths });
    return { ok: true };
  }

  startClipboardWatch() {
    if (this.clipWatch) this.clipWatch.stop();
    this.clipWatch = clip.watchClipboard(
      this.clipboard,
      (content) => {
        if (!this.active || !this.mayShareClipboard(this.active.sessionId)) return;
        // Copied files stay here: they are only carried from the viewer to this computer.
        if (content.kind === "files") return;
        this.send("host:clip", this.active.sessionId, content.kind === "text" ? content.text : content.png);
      },
      { onError: (error) => log.warn("clipboard", error) }
    );
  }

  downloadsDir() {
    return this.store.get().downloadsDir || path.join(os.homedir(), "Downloads", "Jangkau");
  }

  fileBegin(sessionId, fid, name, size) {
    if (!this.isActive(sessionId) || !this.active.control) return { ok: false, reason: "not-allowed" };
    if (!FILE_ID.test(String(fid)) || this.active.files.has(fid)) return { ok: false, reason: "bad-request" };
    if (!Number.isSafeInteger(size) || size < 0 || size > MAX_FILE_BYTES) return { ok: false, reason: "too-large" };
    if (this.active.files.size >= MAX_OPEN_FILES) return { ok: false, reason: "busy" };
    try {
      const dir = this.downloadsDir();
      fs.mkdirSync(dir, { recursive: true });
      const target = uniquePath(dir, safeFileName(name));
      const fd = fs.openSync(target, "wx");
      this.active.files.set(fid, { fd, target, size, received: 0 });
      return { ok: true, name: path.basename(target) };
    } catch (error) {
      log.error("could not create received file", error);
      return { ok: false, reason: "write-failed" };
    }
  }

  fileChunk(sessionId, fid, data) {
    if (!this.isActive(sessionId)) return;
    const file = this.active.files.get(fid);
    if (!file || !(data instanceof Uint8Array)) return;
    if (file.received + data.byteLength > file.size) {
      this.fileAbort(sessionId, fid);
      return;
    }
    try {
      fs.writeSync(file.fd, data);
      file.received += data.byteLength;
    } catch (error) {
      log.error("could not write received file", error);
      this.fileAbort(sessionId, fid);
    }
  }

  fileEnd(sessionId, fid) {
    if (!this.isActive(sessionId)) return { ok: false, reason: "not-allowed" };
    const file = this.active.files.get(fid);
    if (!file) return { ok: false, reason: "unknown-file" };
    this.active.files.delete(fid);
    try {
      fs.closeSync(file.fd);
    } catch {}
    if (file.received !== file.size) {
      try {
        fs.unlinkSync(file.target);
      } catch {}
      return { ok: false, reason: "incomplete" };
    }
    const name = path.basename(file.target);
    this.active.received.set(fid, file.target);
    this.stats.filesReceived.push(file.target);
    log.info(`received file ${file.target} (${file.size} bytes) from ${this.active.viewerName}`);
    if (!this.test && Notification.isSupported()) {
      const note = new Notification({ title: "File received", body: `${name} from ${this.active.viewerName}` });
      note.on("click", () => shell.showItemInFolder(file.target));
      note.show();
    }
    return { ok: true, name };
  }

  fileAbort(sessionId, fid) {
    if (!this.isActive(sessionId)) return;
    const file = this.active.files.get(fid);
    if (!file) return;
    this.active.files.delete(fid);
    try {
      fs.closeSync(file.fd);
    } catch {}
    try {
      fs.unlinkSync(file.target);
    } catch {}
  }

  stopControl() {
    if (!this.active || !this.active.control) return;
    this.active.control = false;
    this.injector.releaseAll();
    this.send("host:control", this.active.sessionId, false);
    log.info(`session ${this.active.sessionId}: control switched off on this computer`);
    this.updateBanner();
    this.onChange();
  }

  requestEnd() {
    if (!this.active) return;
    const { sessionId } = this.active;
    this.send("host:end", sessionId);
    this.end(sessionId, "ended on this computer");
  }

  end(sessionId, reason) {
    if (!this.isActive(sessionId)) return;
    const active = this.active;
    this.active = null;
    if (powerSaveBlocker.isStarted(active.awake)) powerSaveBlocker.stop(active.awake);
    this.injector.releaseAll();
    if (this.clipWatch) this.clipWatch.stop();
    this.clipWatch = null;
    this.gate = null;
    clearInterval(this.warningsTimer);
    this.warningsTimer = null;
    for (const fid of [...active.files.keys()]) {
      const file = active.files.get(fid);
      try {
        fs.closeSync(file.fd);
        fs.unlinkSync(file.target);
      } catch {}
    }
    screen.removeListener("display-added", this.onDisplaysChanged);
    screen.removeListener("display-removed", this.onDisplaysChanged);
    screen.removeListener("display-metrics-changed", this.onDisplaysChanged);
    this.hideBanner();
    log.info(`session ${sessionId} ended: ${reason || "closed"}`);
    this.onChange();
  }

  // Engine reloaded or crashed: nothing it started may outlive it.
  reset() {
    if (this.consent) this.finishConsent("cancelled");
    this.pending.clear();
    if (this.active) this.end(this.active.sessionId, "engine restarted");
  }

  bannerPayload(webContents) {
    if (!this.banner || this.banner.webContents !== webContents || !this.active) return null;
    return { ...this.publicState() };
  }

  isBanner(webContents) {
    return Boolean(this.banner && !this.banner.isDestroyed() && this.banner.webContents === webContents);
  }

  showBanner() {
    this.hideBanner();
    const area = screen.getPrimaryDisplay().workArea;
    const width = 580;
    const banner = windows.create({
      page: ["banner", "banner.html"],
      preload: "banner.js",
      test: Boolean(this.test),
      width,
      height: 46,
      x: Math.round(area.x + (area.width - width) / 2),
      y: area.y + 8,
      frame: false,
      resizable: false,
      movable: true,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      hasShadow: true,
      // White glass over whatever is behind it.
      ...windows.glass("#f6f6f8"),
      title: "Jangkau session"
    });
    // Visible to the person here, left out of the picture sent to the viewer.
    banner.setContentProtection(true);
    banner.setAlwaysOnTop(true, "screen-saver");
    banner.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    banner.once("ready-to-show", () => {
      if (!(this.test && this.test.hidden)) banner.showInactive();
    });
    banner.on("closed", () => {
      if (this.banner === banner) this.banner = null;
    });
    this.banner = banner;
  }

  updateBanner() {
    if (this.banner && !this.banner.isDestroyed() && this.active) this.banner.webContents.send("banner:update", this.publicState());
  }

  hideBanner() {
    const banner = this.banner;
    this.banner = null;
    if (banner && !banner.isDestroyed()) banner.close();
  }
}

module.exports = { HostSessions, cleanName, safeFileName };
