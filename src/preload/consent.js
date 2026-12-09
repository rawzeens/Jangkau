"use strict";

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("consent", {
  get: () => ipcRenderer.invoke("consent:get"),
  decide: (choice) => ipcRenderer.invoke("consent:decide", choice)
});
