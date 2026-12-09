"use strict";

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("jangkau", {
  state: () => ipcRenderer.invoke("app:state"),
  onState: (callback) => {
    const listener = (event, state) => callback(state);
    ipcRenderer.on("app:state", listener);
    return () => ipcRenderer.removeListener("app:state", listener);
  },
  copyId: () => ipcRenderer.invoke("app:copy-id"),
  connect: (id, password) => ipcRenderer.invoke("app:connect", { id, password }),
  removeRecent: (id) => ipcRenderer.invoke("app:remove-recent", id),
  setPassword: (password) => ipcRenderer.invoke("app:set-password", password),
  clearPassword: () => ipcRenderer.invoke("app:clear-password"),
  saveSettings: (patch) => ipcRenderer.invoke("app:save-settings", patch),
  newId: () => ipcRenderer.invoke("app:new-id"),
  requestPermission: (kind) => ipcRenderer.invoke("app:permission", kind),
  checkUpdates: () => ipcRenderer.invoke("app:check-updates"),
  openUrl: (url) => ipcRenderer.invoke("app:open-url", url),
  chooseFolder: () => ipcRenderer.invoke("app:choose-folder"),
  openFolder: (which) => ipcRenderer.invoke("app:open-folder", which),
  endHostSession: () => ipcRenderer.invoke("app:end-host-session"),
  stopHostControl: () => ipcRenderer.invoke("app:stop-host-control")
});
