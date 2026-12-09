"use strict";

const { desktopCapturer, screen } = require("electron");

// Pairs every connected display with the desktopCapturer source that films it.
async function listDisplays() {
  const displays = screen.getAllDisplays();
  const primaryId = screen.getPrimaryDisplay().id;
  const sources = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: 0, height: 0 } });

  return displays.map((display, index) => {
    const source = sources.find((s) => s.display_id && s.display_id === String(display.id)) || sources[index] || null;
    return {
      id: String(display.id),
      sourceId: source ? source.id : null,
      label: `Display ${index + 1}${display.id === primaryId ? " (main)" : ""}`,
      primary: display.id === primaryId,
      width: Math.round(display.size.width * display.scaleFactor),
      height: Math.round(display.size.height * display.scaleFactor),
      scaleFactor: display.scaleFactor,
      bounds: { ...display.bounds }
    };
  });
}

function fakeDisplays() {
  return [
    {
      id: "test-1",
      sourceId: "fake",
      label: "Display 1 (main)",
      primary: true,
      width: 1280,
      height: 720,
      scaleFactor: 1,
      bounds: { x: 0, y: 0, width: 1280, height: 720 }
    }
  ];
}

// What the viewer is told about each display. Bounds and source ids stay on this side.
function publicDisplay(display) {
  return { id: display.id, label: display.label, primary: display.primary, width: display.width, height: display.height };
}

module.exports = { fakeDisplays, listDisplays, publicDisplay };
