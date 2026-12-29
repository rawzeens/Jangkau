"use strict";

const { contextBridge, ipcRenderer } = require("electron");

function listen(channel, callback) {
  ipcRenderer.on(channel, (event, ...args) => callback(...args));
}

contextBridge.exposeInMainWorld("session", {
  info: () => ipcRenderer.invoke("session:info"),
  authProof: (challenge, viewerPeer) => ipcRenderer.invoke("session:auth-proof", challenge, viewerPeer),
  connected: (host) => ipcRenderer.send("session:connected", host),
  disconnected: (report) => ipcRenderer.send("session:disconnected", report),
  setCapture: (on) => ipcRenderer.send("session:capture", on),
  clipIn: (text) => ipcRenderer.send("session:clip-in", text),
  fullscreen: () => ipcRenderer.invoke("session:fullscreen"),
  close: () => ipcRenderer.send("session:close"),
  savePrefs: (prefs) => ipcRenderer.send("session:prefs", prefs),
  testReport: (report) => ipcRenderer.send("session:test-report", report),
  testKeys: () => ipcRenderer.invoke("session:test-keys"),
  testMouse: (x, y) => ipcRenderer.invoke("session:test-mouse", x, y),
  testClicks: (x, y) => ipcRenderer.invoke("session:test-clicks", x, y),
  onKey: (callback) => listen("session:key", callback),
  onBlur: (callback) => listen("session:blur", callback),
  onClip: (callback) => listen("session:clip", callback),
  onFullScreen: (callback) => listen("session:fullscreen-changed", callback)
});
