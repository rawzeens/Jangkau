"use strict";

// macOS keeps screen capture and input injection behind two privacy switches.
// Windows needs neither, so every check there reports "granted".

const { desktopCapturer, shell, systemPreferences } = require("electron");

const PANES = {
  screen: "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture",
  accessibility: "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility"
};

function status() {
  if (process.platform !== "darwin") return { needed: false, screen: "granted", accessibility: "granted" };
  let screenStatus = "unknown";
  try {
    screenStatus = systemPreferences.getMediaAccessStatus("screen");
  } catch {}
  let accessibility = "denied";
  try {
    accessibility = systemPreferences.isTrustedAccessibilityClient(false) ? "granted" : "denied";
  } catch {}
  return { needed: true, screen: screenStatus, accessibility };
}

async function request(kind) {
  if (process.platform !== "darwin") return status();
  if (kind === "accessibility") {
    // Shows the system prompt the first time, then the user flips the switch in Settings.
    if (!systemPreferences.isTrustedAccessibilityClient(true)) await shell.openExternal(PANES.accessibility);
  } else if (kind === "screen") {
    // Asking for sources registers the app in the Screen Recording list (and prompts once).
    try {
      await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: 1, height: 1 } });
    } catch {}
    if (systemPreferences.getMediaAccessStatus("screen") !== "granted") await shell.openExternal(PANES.screen);
  }
  return status();
}

module.exports = { request, status };
