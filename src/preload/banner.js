"use strict";

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("banner", {
  get: () => ipcRenderer.invoke("banner:get"),
  stopControl: () => ipcRenderer.send("banner:stop-control"),
  end: () => ipcRenderer.send("banner:end"),
  onUpdate: (callback) => ipcRenderer.on("banner:update", (event, state) => callback(state))
});
