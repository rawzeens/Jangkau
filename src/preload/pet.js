"use strict";

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("pet", {
  onState: (callback) => ipcRenderer.on("pet:state", (event, state) => callback(state))
});
