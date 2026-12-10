"use strict";

const path = require("path");
const { BrowserWindow, nativeTheme, shell, systemPreferences } = require("electron");

const ROOT = path.join(__dirname, "..", "..");
const RENDERER = path.join(ROOT, "src", "renderer");
const PRELOAD = path.join(ROOT, "src", "preload");
const ALLOWED_EXTERNAL = /^https:\/\/github\.com\/rawzeens\/Jangkau(\/|$)/;

function rendererFile(...parts) {
  return path.join(RENDERER, ...parts);
}

// The accent colour picked in System Settings (or Windows' personalisation), so
// buttons and focus rings look like the rest of the system. Null where unknown.
function accentColor() {
  try {
    const value = systemPreferences.getAccentColor ? systemPreferences.getAccentColor() : "";
    if (/^[0-9a-f]{6}([0-9a-f]{2})?$/i.test(value || "")) return `#${value.slice(0, 6)}`;
  } catch {}
  return null;
}

// Window colour before the page paints, following light or dark appearance.
function background(light, dark) {
  return nativeTheme.shouldUseDarkColors ? dark : light;
}

// Pages style themselves for the platform (data-platform on <html>) and the accent colour.
function nativeLook(win) {
  const accent = accentColor();
  win.webContents.on("dom-ready", () => {
    if (accent) win.webContents.insertCSS(`:root { --accent: ${accent}; }`).catch(() => {});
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
  win.webContents.on("will-navigate", (event) => event.preventDefault());
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (ALLOWED_EXTERNAL.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  win.loadFile(rendererFile(...page));
  return win;
}

module.exports = { ALLOWED_EXTERNAL, ROOT, accentColor, background, create, rendererFile };
