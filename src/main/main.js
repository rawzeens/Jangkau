"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const { app, Menu, Notification, clipboard, dialog, ipcMain, nativeTheme, powerMonitor, screen, session, shell } = require("electron");

// Test hooks only exist in a development checkout, never in a packaged build.
const TEST = !app.isPackaged && process.env.JANGKAU_TEST === "1"
  ? {
      fakeCapture: process.env.JANGKAU_FAKE_CAPTURE === "1",
      fakeInputLog: process.env.JANGKAU_FAKE_INPUT || null,
      autoAccept: process.env.JANGKAU_AUTO_ACCEPT || "control",
      autoConnect: process.env.JANGKAU_AUTO_CONNECT || null,
      autoPassword: process.env.JANGKAU_AUTO_PASSWORD || null,
      retry: process.env.JANGKAU_TEST_RETRY === "1",
      setPassword: process.env.JANGKAU_SET_PASSWORD || null,
      report: process.env.JANGKAU_TEST_REPORT || null,
      shots: process.env.JANGKAU_SCREENSHOTS || null,
      hidden: process.env.JANGKAU_TEST_HIDDEN === "1",
      timeoutMs: Number(process.env.JANGKAU_TEST_TIMEOUT_MS) || 60000
    }
  : null;
if (!app.isPackaged && process.env.JANGKAU_USER_DATA) app.setPath("userData", path.resolve(process.env.JANGKAU_USER_DATA));

const log = require("./log");
const auth = require("./auth");
const clip = require("./clip");
const config = require("./config");
const permissions = require("./permissions");
const updates = require("./updates");
const windows = require("./windows");
const { createTray } = require("./tray");
const { InputInjector, helperPathFor } = require("./input");
const { HostSessions } = require("./host-session");
const { ViewerSessions } = require("./viewer-sessions");
const { Pet } = require("./pet");

log.init(path.join(app.getPath("userData"), "logs"));

// Tests never read or write the real clipboard. Both sides run in this one process,
// so each gets a clipboard of its own.
if (TEST) {
  TEST.clipboard = process.env.JANGKAU_TEST_CLIPBOARD === "1";
  TEST.fakeClipboard = { viewer: clip.memoryClipboard(), host: clip.memoryClipboard() };
}

const store = config.createStore(app.getPath("userData"));
let mainWindow = null;
let engineWindow = null;
let trayHandle = null;
let quitting = false;
let engineStatus = { status: "connecting", detail: "" };
let updateInfo = null;
let engineRestarts = 0;
let stateTimer = null;

const injector = new InputInjector({
  helperPath: helperPathFor({
    platform: process.platform,
    isPackaged: app.isPackaged,
    resourcesPath: process.resourcesPath,
    appRoot: windows.ROOT
  }),
  fakeLogFile: TEST && TEST.fakeInputLog,
  toScreenPoint: (point) => (process.platform === "win32" ? screen.dipToScreenPoint(point) : point)
});

async function shot(win, name) {
  if (!TEST || !TEST.shots || !win || win.isDestroyed()) return;
  try {
    const image = await win.webContents.capturePage();
    fs.mkdirSync(TEST.shots, { recursive: true });
    fs.writeFileSync(path.join(TEST.shots, `${name}.png`), image.toPNG());
  } catch (error) {
    log.warn(`screenshot ${name} failed`, error);
  }
}

const host = new HostSessions({ store, injector, test: TEST, onChange: pushState, shot });
const pet = new Pet({ test: TEST });
const viewers = new ViewerSessions({ store, test: TEST, peerOptions, onChange: onViewerChange, onMood: (mood) => pet.setMood(mood), onTestReport: finishTest });

function peerOptions() {
  const c = store.get();
  const iceServers = [{ urls: ["stun:stun.l.google.com:19302", "stun:stun.cloudflare.com:3478"] }];
  const turnUrls = String(c.turn.urls || "")
    .split(/[\s,]+/)
    .filter((url) => /^(turns?|stun):/i.test(url));
  if (turnUrls.length) iceServers.push({ urls: turnUrls, username: c.turn.username, credential: c.turn.credential });
  const options = { debug: 1, config: { iceServers } };
  // Test only: relay addresses alone, with no relay set up, so no link can be made.
  if (TEST && process.env.JANGKAU_TEST_NO_LINK) options.config.iceTransportPolicy = "relay";
  if (c.signaling.mode === "custom" && c.signaling.host) {
    Object.assign(options, {
      host: c.signaling.host,
      port: Number(c.signaling.port) || 443,
      path: c.signaling.path || "/",
      key: c.signaling.key || "peerjs",
      secure: c.signaling.secure !== false
    });
  }
  return options;
}

function deviceName() {
  return config.deviceName(store.get());
}

function appState() {
  const c = store.get();
  return {
    id: c.id,
    formattedId: config.formatId(c.id),
    deviceName: deviceName(),
    deviceNameSet: Boolean(c.deviceName),
    status: engineStatus.status,
    statusDetail: engineStatus.detail,
    unattended: Boolean(c.unattended),
    openAtLogin: c.openAtLogin,
    shareClipboard: c.shareClipboard,
    pet: c.pet,
    signaling: c.signaling,
    turn: c.turn,
    recents: c.recents.map((r) => ({ ...r, formattedId: config.formatId(r.id) })),
    downloadsDir: host.downloadsDir(),
    version: app.getVersion(),
    platform: process.platform,
    permissions: permissions.status(),
    update: updateInfo,
    hostSession: host.publicState(),
    consentOpen: Boolean(host.consent),
    canLaunchAtLogin: app.isPackaged && process.platform !== "linux"
  };
}

function pushState() {
  clearTimeout(stateTimer);
  stateTimer = setTimeout(() => {
    if (quitting) return;
    const state = appState();
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("app:state", state);
    if (trayHandle) trayHandle.update({ formattedId: state.formattedId, status: state.status, session: state.hostSession });
    host.updateBanner();
    // Away while someone views this computer: not in their picture, not under their mouse.
    pet.setVisible(store.get().pet === true && !host.active);
  }, 30);
}

function onViewerChange() {
  updateDock();
  pushState();
}

function updateDock() {
  if (process.platform !== "darwin" || !app.dock) return;
  const visible = (mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible()) || viewers.count() > 0;
  if (visible) app.dock.show();
  else app.dock.hide();
}

function showMain() {
  if (!mainWindow || mainWindow.isDestroyed()) createMainWindow(true);
  else {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  }
  updateDock();
}

function createMainWindow(show) {
  mainWindow = windows.create({
    page: ["app", "index.html"],
    preload: "app.js",
    test: Boolean(TEST),
    width: 860,
    height: 580,
    minWidth: 700,
    minHeight: 480,
    title: "Jangkau",
    backgroundColor: "#f4f4f6",
    // Traffic lights inside the glass sidebar on a Mac.
    ...(process.platform === "darwin" ? { titleBarStyle: "hiddenInset", trafficLightPosition: { x: 26, y: 26 } } : {})
  });
  mainWindow.once("ready-to-show", () => {
    if (show && !(TEST && TEST.hidden)) mainWindow.show();
    updateDock();
  });
  mainWindow.on("close", (event) => {
    if (quitting) return;
    event.preventDefault();
    mainWindow.hide();
    updateDock();
    if (process.platform !== "darwin" && !store.get().trayHintShown && Notification.isSupported()) {
      store.update({ trayHintShown: true });
      new Notification({ title: "Jangkau is still running", body: "It stays in the tray so this computer can be reached. Quit it from the tray icon, or open Jangkau again to get this window back." }).show();
    }
  });
  mainWindow.on("closed", () => {
    mainWindow = null;
  });
}

function createEngine() {
  engineStatus = { status: "connecting", detail: "" };
  engineWindow = windows.create({
    page: ["engine", "engine.html"],
    preload: "engine.js",
    test: Boolean(TEST),
    width: 320,
    height: 200,
    webPreferences: { backgroundThrottling: false }
  });
  const contents = engineWindow.webContents;
  host.setEngine(contents);
  contents.on("render-process-gone", (event, details) => {
    log.error(`engine renderer gone: ${details.reason}`);
    restartEngine();
  });
  const win = engineWindow;
  win.on("closed", () => {
    if (engineWindow === win) engineWindow = null;
  });
}

function restartEngine() {
  host.reset();
  const old = engineWindow;
  engineWindow = null;
  if (old && !old.isDestroyed()) old.destroy();
  if (quitting) return;
  engineRestarts += 1;
  setTimeout(createEngine, Math.min(30000, 500 * 2 ** Math.min(engineRestarts, 6)));
  pushState();
}

function isEngine(event) {
  return Boolean(engineWindow && !engineWindow.isDestroyed() && event.sender === engineWindow.webContents);
}

function isMain(event) {
  return Boolean(mainWindow && !mainWindow.isDestroyed() && event.sender === mainWindow.webContents);
}

function registerEngineIpc() {
  const handle = (channel, fn) => ipcMain.handle(channel, (event, ...args) => (isEngine(event) ? fn(...args) : null));
  const on = (channel, fn) => ipcMain.on(channel, (event, ...args) => (isEngine(event) ? fn(...args) : null));

  handle("engine:options", () => ({
    peerId: config.peerIdFor(store.get().id),
    peer: peerOptions(),
    test: TEST ? { fakeCapture: TEST.fakeCapture } : null
  }));
  on("engine:status", (status) => {
    const next = ["online", "connecting", "offline"].includes(status && status.status) ? status.status : "offline";
    const changed = next !== engineStatus.status;
    engineStatus = { status: next, detail: String((status && status.detail) || "").slice(0, 160) };
    if (next === "online") engineRestarts = 0;
    if (changed) log.info(`signaling ${next}${engineStatus.detail ? `: ${engineStatus.detail}` : ""}`);
    pushState();
    if (TEST && TEST.autoConnect && next === "online" && !TEST.connectStarted) {
      TEST.connectStarted = true;
      const result = viewers.open({ id: TEST.autoConnect, password: TEST.autoPassword });
      if (!result.ok) finishTest(null, { ok: false, error: result.error });
    }
  });
  on("engine:log", (level, message) => (level === "error" ? log.error : log.info)(`engine: ${String(message).slice(0, 300)}`));
  handle("host:hello", (connId, info) => host.hello(connId, info));
  handle("host:proof", (connId, proof) => host.proof(connId, proof));
  handle("host:consent", (connId) => host.askConsent(connId));
  on("host:cancel", (connId) => host.cancel(connId));
  handle("host:source", (sessionId, displayId) => host.source(sessionId, displayId));
  on("host:input", (sessionId, msg) => host.input(sessionId, msg));
  on("host:clip-in", (sessionId, data) => host.clipIn(sessionId, data));
  handle("host:clip-files", (sessionId, fids) => host.clipFiles(sessionId, fids));
  handle("host:file-begin", (sessionId, fid, name, size) => host.fileBegin(sessionId, fid, name, size));
  on("host:file-chunk", (sessionId, fid, data) => host.fileChunk(sessionId, fid, data));
  handle("host:file-end", (sessionId, fid) => host.fileEnd(sessionId, fid));
  on("host:file-abort", (sessionId, fid) => host.fileAbort(sessionId, fid));
  on("host:ended", (sessionId, reason) => host.end(sessionId, String(reason || "closed").slice(0, 80)));
}

function registerPopupIpc() {
  ipcMain.handle("consent:get", (event) => host.consentPayload(event.sender));
  ipcMain.handle("consent:decide", (event, choice) => host.decide(event.sender, choice));
  ipcMain.handle("banner:get", (event) => host.bannerPayload(event.sender));
  ipcMain.on("banner:stop-control", (event) => host.isBanner(event.sender) && host.stopControl());
  ipcMain.on("banner:end", (event) => host.isBanner(event.sender) && host.requestEnd());
}

function cleanText(value, max) {
  return String(value || "").replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, max);
}

function validateSettings(patch) {
  const c = store.get();
  const next = {};
  if ("deviceName" in patch) next.deviceName = cleanText(patch.deviceName, 48);
  if ("shareClipboard" in patch) next.shareClipboard = Boolean(patch.shareClipboard);
  if ("pet" in patch) next.pet = Boolean(patch.pet);
  if ("openAtLogin" in patch) next.openAtLogin = Boolean(patch.openAtLogin);
  if ("downloadsDir" in patch) {
    const dir = String(patch.downloadsDir || "");
    if (dir && !path.isAbsolute(dir)) throw new Error("Pick a folder for received files.");
    next.downloadsDir = dir;
  }
  if (patch.signaling) {
    const s = patch.signaling;
    const mode = s.mode === "custom" ? "custom" : "cloud";
    const signaling = { ...c.signaling, mode };
    if (mode === "custom") {
      const hostName = cleanText(s.host, 253).replace(/^(wss?|https?):\/\//i, "").replace(/\/.*$/, "");
      if (!/^[A-Za-z0-9.-]+$/.test(hostName)) throw new Error("Server host looks wrong. Use a name like peer.example.com.");
      const port = Number(s.port);
      if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Server port must be between 1 and 65535.");
      let serverPath = cleanText(s.path, 120) || "/";
      if (!serverPath.startsWith("/")) serverPath = `/${serverPath}`;
      Object.assign(signaling, { host: hostName, port, path: serverPath, key: cleanText(s.key, 64) || "peerjs", secure: s.secure !== false });
    }
    next.signaling = signaling;
  }
  if (patch.turn) {
    const urls = String(patch.turn.urls || "")
      .split(/[\s,]+/)
      .filter(Boolean);
    const bad = urls.find((url) => !/^(turns?|stun):[^\s]+$/i.test(url));
    if (bad) throw new Error(`"${bad.slice(0, 60)}" is not a turn:, turns: or stun: address.`);
    next.turn = { urls: urls.join(", "), username: cleanText(patch.turn.username, 256), credential: String(patch.turn.credential || "").slice(0, 256) };
  }
  return next;
}

function applyLoginItem(openAtLogin) {
  if (!app.isPackaged || process.platform === "linux") return;
  app.setLoginItemSettings({ openAtLogin, args: process.platform === "win32" ? ["--hidden"] : [] });
}

function registerAppIpc() {
  const handle = (channel, fn) => ipcMain.handle(channel, (event, ...args) => (isMain(event) ? fn(...args) : null));

  handle("app:state", () => appState());
  handle("app:copy-id", () => {
    clipboard.writeText(store.get().id);
    return true;
  });
  handle("app:connect", (request) => viewers.open({ id: request && request.id, password: request && request.password }));
  handle("app:remove-recent", (id) => {
    store.removeRecent(String(id));
    pushState();
    return true;
  });
  handle("app:set-password", async (password) => {
    try {
      const verifier = await auth.createVerifier(password);
      store.update({ unattended: verifier });
      host.limiter.reset();
      log.info("unattended access password set");
      pushState();
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });
  handle("app:clear-password", () => {
    store.update({ unattended: null });
    log.info("unattended access switched off");
    pushState();
    return { ok: true };
  });
  handle("app:save-settings", (patch) => {
    try {
      const before = store.get();
      const next = validateSettings(patch || {});
      store.update(next);
      if ("openAtLogin" in next) applyLoginItem(next.openAtLogin);
      const reconnect =
        (next.signaling && JSON.stringify(next.signaling) !== JSON.stringify(before.signaling)) ||
        (next.turn && JSON.stringify(next.turn) !== JSON.stringify(before.turn));
      if (reconnect) restartEngine();
      pushState();
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });
  handle("app:new-id", () => {
    if (host.active) return { ok: false, error: "End the current session first." };
    store.update({ id: config.generateId() });
    log.info("new ID generated");
    restartEngine();
    return { ok: true };
  });
  handle("app:permission", async (kind) => {
    const result = await permissions.request(kind === "accessibility" ? "accessibility" : "screen");
    pushState();
    return result;
  });
  handle("app:check-updates", async () => {
    try {
      updateInfo = await updates.check(app.getVersion());
      pushState();
      return { ok: true, update: updateInfo };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });
  handle("app:open-url", (url) => {
    if (typeof url === "string" && windows.ALLOWED_EXTERNAL.test(url)) shell.openExternal(url);
    return true;
  });
  handle("app:choose-folder", async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: "Folder for received files",
      defaultPath: host.downloadsDir(),
      properties: ["openDirectory", "createDirectory"]
    });
    return result.canceled ? null : result.filePaths[0];
  });
  handle("app:open-folder", (which) => {
    const target = which === "logs" ? log.dir() : host.downloadsDir();
    if (target) {
      fs.mkdirSync(target, { recursive: true });
      shell.openPath(target);
    }
    return true;
  });
  handle("app:end-host-session", () => {
    host.requestEnd();
    return true;
  });
  handle("app:stop-host-control", () => {
    host.stopControl();
    return true;
  });
}

function buildMenu() {
  if (process.platform !== "darwin") {
    Menu.setApplicationMenu(null);
    return;
  }
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: app.name,
        submenu: [
          { role: "about" },
          { type: "separator" },
          { label: "Open Jangkau", click: showMain },
          { type: "separator" },
          { role: "hide" },
          { role: "hideOthers" },
          { type: "separator" },
          { role: "quit" }
        ]
      },
      { role: "editMenu" },
      { role: "windowMenu" }
    ])
  );
}

let testFinished = false;
async function finishTest(viewerState, report) {
  if (!TEST || testFinished) return;
  testFinished = true;
  await shot(mainWindow, "main");
  if (mainWindow && !mainWindow.isDestroyed()) {
    await mainWindow.webContents.executeJavaScript('document.querySelector(\'[data-view="settings"]\').click()').catch(() => {});
    await new Promise((resolve) => setTimeout(resolve, 200));
    await shot(mainWindow, "settings");
  }
  if (viewerState) await shot(viewerState.win, "session");
  await shot(host.banner, "banner");
  await shot(pet.win, "pet");
  const result = {
    ...report,
    pet: { visible: Boolean(pet.win), mood: pet.mood },
    host: { ...host.stats, activeAtReport: Boolean(host.active), via: host.active && host.active.via, control: host.active && host.active.control }
  };
  if (TEST.report) fs.writeFileSync(TEST.report, JSON.stringify(result, null, 2));
  quitting = true;
  clearTimeout(stateTimer);
  setTimeout(() => app.exit(0), 300);
}

function checkUpdatesLater() {
  if (TEST) return;
  const run = async () => {
    try {
      updateInfo = await updates.check(app.getVersion());
      pushState();
    } catch (error) {
      log.info(`update check skipped: ${error.message}`);
    }
  };
  setTimeout(run, 15000);
  setInterval(run, 12 * 60 * 60 * 1000);
}

function launchedHidden() {
  if (TEST) return TEST.hidden;
  if (process.argv.includes("--hidden")) return true;
  try {
    return process.platform === "darwin" && app.getLoginItemSettings().wasOpenedAtLogin;
  } catch {
    return false;
  }
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", showMain);

  app.whenReady().then(async () => {
    log.info(`Jangkau ${app.getVersion()} starting on ${process.platform} ${os.release()}${TEST ? " (test mode)" : ""}`);
    if (process.platform === "win32") app.setAppUserModelId("io.github.rawzeens.jangkau");
    // Jangkau is always light: white glass, whatever the system appearance.
    nativeTheme.themeSource = "light";
    store.load();
    if (TEST && TEST.setPassword) store.update({ unattended: await auth.createVerifier(TEST.setPassword) });

    // Only the engine window may capture the screen, and only through getUserMedia.
    // Electron asks for a desktop source as "display-capture" and checks it as "media";
    // no window ever gets the microphone.
    const isEngine = (contents) => Boolean(engineWindow && contents === engineWindow.webContents);
    session.defaultSession.setPermissionRequestHandler((contents, permission, callback, details) => {
      const types = (details && details.mediaTypes) || [];
      callback(isEngine(contents) && ["media", "display-capture"].includes(permission) && !types.includes("audio"));
    });
    session.defaultSession.setPermissionCheckHandler((contents, permission) => {
      return isEngine(contents) && ["media", "display-capture"].includes(permission);
    });

    registerEngineIpc();
    registerPopupIpc();
    registerAppIpc();
    viewers.register(ipcMain);
    buildMenu();

    trayHandle = createTray({ onOpen: showMain, onEndSession: () => host.requestEnd(), onQuit: () => app.quit() });
    createEngine();
    createMainWindow(!launchedHidden());
    // Re-register only when wanted: the app may have moved since the box was ticked.
    if (app.isPackaged && store.get().openAtLogin) applyLoginItem(true);
    pushState();
    checkUpdatesLater();

    powerMonitor.on("suspend", () => engineWindow && engineWindow.webContents.send("engine:sleep"));
    powerMonitor.on("resume", () => engineWindow && engineWindow.webContents.send("engine:resume"));

    if (TEST) {
      setTimeout(() => finishTest(null, { ok: false, error: `test timed out after ${TEST.timeoutMs} ms`, status: engineStatus }), TEST.timeoutMs);
    }
  });

  app.on("activate", showMain);
  app.on("window-all-closed", () => {
    // Stay in the tray so this computer can still be reached.
  });
  app.on("before-quit", () => {
    quitting = true;
    if (host.active) host.requestEnd();
    injector.stop();
    pet.setVisible(false);
  });
}

process.on("uncaughtException", (error) => log.error("uncaught", error));
process.on("unhandledRejection", (error) => log.error("unhandled rejection", error));
