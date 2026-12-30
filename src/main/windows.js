"use strict";

const path = require("path");
const { BrowserWindow, shell } = require("electron");

const ROOT = path.join(__dirname, "..", "..");
const RENDERER = path.join(ROOT, "src", "renderer");
const PRELOAD = path.join(ROOT, "src", "preload");
const ALLOWED_EXTERNAL = /^https:\/\/github\.com\/rawzeens\/Jangkau(\/|$)/;

function rendererFile(...parts) {
  return path.join(RENDERER, ...parts);
}

// Frosted glass behind a small window: on a Mac, the window blurs what is under it
// (vibrancy) and the page lays white over that. Elsewhere, a plain light background.
function glass(fallback) {
  if (process.platform !== "darwin") return { backgroundColor: fallback };
  return { vibrancy: "popover", visualEffectState: "active", backgroundColor: "#00000000" };
}

// Pages style themselves for the platform (data-platform on <html>).
function nativeLook(win) {
  win.webContents.on("dom-ready", () => {
    win.webContents.executeJavaScript(`document.documentElement.dataset.platform = ${JSON.stringify(process.platform)};`).catch(() => {});
  });
}

// Every window runs sandboxed, without Node, and can only reach the main process
// through its own preload. Navigation away from the bundled pages is refused.
function create({ page, preload, test = false, ...options }) {
  const win = new BrowserWindow({
    show: false,
    ...options,
    webPreferences: {
      preload: path.join(PRELOAD, preload),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      backgroundThrottling: !test,
      ...(options.webPreferences || {})
    }
  });
  win.setMenuBarVisibility(false);
  nativeLook(win);
  // A page may reload itself (Try Again in a session window); Electron reports that
  // as a navigation too.
  win.webContents.on("will-navigate", (event) => {
    if (event.url !== win.webContents.getURL()) event.preventDefault();
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (ALLOWED_EXTERNAL.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  win.loadFile(rendererFile(...page));
  return win;
}

module.exports = { ALLOWED_EXTERNAL, ROOT, create, glass, rendererFile };
