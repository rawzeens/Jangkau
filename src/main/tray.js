"use strict";

const path = require("path");
const { Menu, Tray, clipboard, nativeImage } = require("electron");
const { ROOT } = require("./windows");

const ICONS = path.join(ROOT, "src", "renderer", "icons");

function image(active) {
  if (process.platform === "darwin") {
    const icon = nativeImage.createFromPath(path.join(ICONS, active ? "trayActiveTemplate.png" : "trayTemplate.png"));
    icon.setTemplateImage(true);
    return icon;
  }
  return nativeImage.createFromPath(path.join(ICONS, active ? "tray-active.png" : "tray.png"));
}

function createTray({ onOpen, onEndSession, onQuit }) {
  const tray = new Tray(image(false));
  let lastActive = null;

  function update({ formattedId, status, session }) {
    const active = Boolean(session);
    if (active !== lastActive) {
      tray.setImage(image(active));
      lastActive = active;
    }
    const statusLabel = status === "online" ? "Ready for connections" : status === "connecting" ? "Connecting…" : "Offline, retrying";
    tray.setToolTip(active ? `Jangkau: ${session.viewerName || "someone"} is connected` : `Jangkau ${formattedId}`);
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: `Jangkau ID: ${formattedId}`, enabled: false },
        { label: statusLabel, enabled: false },
        { label: "Copy ID", click: () => clipboard.writeText(formattedId.replace(/\s/g, "")) },
        { type: "separator" },
        ...(active
          ? [
              { label: `${session.viewerName || "Someone"} is ${session.control ? "controlling" : "viewing"} this computer`, enabled: false },
              { label: "End Session", click: onEndSession },
              { type: "separator" }
            ]
          : []),
        { label: "Open Jangkau", click: onOpen },
        { label: "Quit Jangkau", click: onQuit }
      ])
    );
  }

  if (process.platform !== "darwin") tray.on("click", onOpen);
  return { tray, update };
}

module.exports = { createTray };
