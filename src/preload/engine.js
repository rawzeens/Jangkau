"use strict";

const { contextBridge, ipcRenderer } = require("electron");

function listen(channel, callback) {
  ipcRenderer.on(channel, (event, ...args) => callback(...args));
}

contextBridge.exposeInMainWorld("engine", {
  options: () => ipcRenderer.invoke("engine:options"),
  status: (status, detail) => ipcRenderer.send("engine:status", { status, detail }),
  log: (level, message) => ipcRenderer.send("engine:log", level, message),
  hello: (connId, info) => ipcRenderer.invoke("host:hello", connId, info),
  proof: (connId, proof) => ipcRenderer.invoke("host:proof", connId, proof),
  consent: (connId) => ipcRenderer.invoke("host:consent", connId),
  cancel: (connId) => ipcRenderer.send("host:cancel", connId),
  source: (sessionId, displayId) => ipcRenderer.invoke("host:source", sessionId, displayId),
  input: (sessionId, msg) => ipcRenderer.send("host:input", sessionId, msg),
  clipIn: (sessionId, data) => ipcRenderer.send("host:clip-in", sessionId, data),
  clipFiles: (sessionId, fids) => ipcRenderer.invoke("host:clip-files", sessionId, fids),
  fileBegin: (sessionId, fid, name, size) => ipcRenderer.invoke("host:file-begin", sessionId, fid, name, size),
  fileChunk: (sessionId, fid, data) => ipcRenderer.send("host:file-chunk", sessionId, fid, data),
  fileEnd: (sessionId, fid) => ipcRenderer.invoke("host:file-end", sessionId, fid),
  fileAbort: (sessionId, fid) => ipcRenderer.send("host:file-abort", sessionId, fid),
  ended: (sessionId, reason) => ipcRenderer.send("host:ended", sessionId, reason),
  onControl: (callback) => listen("host:control", callback),
  onEnd: (callback) => listen("host:end", callback),
  onClip: (callback) => listen("host:clip", callback),
  onDisplays: (callback) => listen("host:displays", callback),
  onWarnings: (callback) => listen("host:warnings", callback),
  onSleep: (callback) => listen("engine:sleep", callback),
  onResume: (callback) => listen("engine:resume", callback)
});
