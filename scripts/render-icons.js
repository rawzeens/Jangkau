"use strict";

// Renders every icon from the SVG sources below. Run with: npm run icons
//   build/icon.png                    app icon (electron-builder makes .icns and .ico from it)
//   src/renderer/icons/app.png        app icon inside the app (connection prompt)
//   src/renderer/icons/tray*.png      menu bar (macOS template) and tray (Windows) icons

const fs = require("fs");
const path = require("path");
const { app, BrowserWindow } = require("electron");

const ROOT = path.join(__dirname, "..");
const ICONS = path.join(ROOT, "src", "renderer", "icons");
const RED = "#ff3b30";

// A macOS pointer, tip at 0,0, 12 wide and 20 tall.
const POINTER = "M0 0 V17 L4 13 L7 20 L10 18.8 L7 12 H12 Z";

// App icon, on Apple's grid: an 824 px tile inside 1024 with room for its shadow.
// A display whose pointer reaches out past the screen's edge. The screen is the
// app's own white environment: pearl with faint warm and cool light.
function appIcon() {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">
  <defs>
    <linearGradient id="tile" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#ffffff"/>
      <stop offset="1" stop-color="#e3e6eb"/>
    </linearGradient>
    <linearGradient id="screen" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#ffffff"/>
      <stop offset="1" stop-color="#eeeef2"/>
    </linearGradient>
    <radialGradient id="warm" cx="0.1" cy="0.05" r="0.75">
      <stop offset="0" stop-color="#ffd2bf" stop-opacity="0.85"/>
      <stop offset="1" stop-color="#ffd2bf" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="cool" cx="0.95" cy="1" r="0.8">
      <stop offset="0" stop-color="#bfe9d8" stop-opacity="0.9"/>
      <stop offset="1" stop-color="#bfe9d8" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="metal" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#dfe1e6"/>
      <stop offset="1" stop-color="#a9adb5"/>
    </linearGradient>
    <clipPath id="screenClip"><rect x="222" y="274" width="580" height="368" rx="18"/></clipPath>
    <filter id="shadow" x="-10%" y="-10%" width="120%" height="125%">
      <feDropShadow dx="0" dy="10" stdDeviation="12" flood-color="#000" flood-opacity="0.28"/>
    </filter>
    <filter id="soft" x="-20%" y="-20%" width="140%" height="140%">
      <feDropShadow dx="0" dy="6" stdDeviation="8" flood-color="#000" flood-opacity="0.3"/>
    </filter>
  </defs>
  <rect x="100" y="100" width="824" height="824" rx="185" fill="url(#tile)" filter="url(#shadow)"/>
  <rect x="101" y="101" width="822" height="822" rx="184" fill="none" stroke="#000" stroke-opacity="0.08" stroke-width="2"/>
  <path d="M470 652 H554 L572 742 H452 Z" fill="url(#metal)"/>
  <rect x="392" y="734" width="240" height="26" rx="13" fill="url(#metal)"/>
  <rect x="200" y="252" width="624" height="412" rx="38" fill="#1d1d1f"/>
  <rect x="222" y="274" width="580" height="368" rx="18" fill="url(#screen)"/>
  <rect x="222" y="274" width="580" height="368" rx="18" fill="url(#warm)"/>
  <rect x="222" y="274" width="580" height="368" rx="18" fill="url(#cool)"/>
  <path d="M222 274 H802 L560 642 H222 Z" fill="#ffffff" fill-opacity="0.28" clip-path="url(#screenClip)"/>
  <g filter="url(#soft)">
    <path transform="translate(590 418) scale(14)" d="${POINTER}" fill="#1d1d1f" stroke="#fff" stroke-width="1" stroke-linejoin="round"/>
  </g>
</svg>`;
}

// Menu bar glyph: black on transparent, macOS tints it for light and dark bars.
// A display with a pointer; during a session the screen fills in.
function trayTemplate(active) {
  const pointer = `<path transform="translate(9.4 5.6) scale(0.42)" d="${POINTER}"`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 18 18">
  <mask id="cut">
    <rect width="18" height="18" fill="#fff"/>
    ${pointer} fill="#000" stroke="#000" stroke-width="5" stroke-linejoin="round"/>
  </mask>
  <g mask="url(#cut)" fill="none" stroke="#000" stroke-width="1.3" stroke-linecap="round">
    <rect x="1.65" y="2.65" width="14.7" height="9.7" rx="1.6" fill="${active ? "#000" : "none"}"/>
    <path d="M9 12.4 V15.1 M6.2 15.4 H11.8"/>
  </g>
  ${pointer} fill="#000"/>
</svg>`;
}

// Windows tray: the app icon at 32 px, with a red dot while a session runs.
function trayColor(active) {
  const icon = appIcon().replace(/<\/svg>$/, "");
  return `${icon}
  ${active ? `<circle cx="790" cy="234" r="170" fill="${RED}" stroke="#fff" stroke-width="40"/>` : ""}
</svg>`;
}

const JOBS = [
  { svg: appIcon(), size: 1024, out: path.join(ROOT, "build", "icon.png") },
  { svg: appIcon(), size: 256, out: path.join(ICONS, "app.png") },
  { svg: trayTemplate(false), size: 18, out: path.join(ICONS, "trayTemplate.png") },
  { svg: trayTemplate(false), size: 36, out: path.join(ICONS, "trayTemplate@2x.png") },
  { svg: trayTemplate(true), size: 18, out: path.join(ICONS, "trayActiveTemplate.png") },
  { svg: trayTemplate(true), size: 36, out: path.join(ICONS, "trayActiveTemplate@2x.png") },
  { svg: trayColor(false), size: 32, out: path.join(ICONS, "tray.png") },
  { svg: trayColor(true), size: 32, out: path.join(ICONS, "tray-active.png") }
];

async function render(win, svg, size) {
  const url = `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
  const dataUrl = await win.webContents.executeJavaScript(`
    new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement("canvas");
        canvas.width = ${size};
        canvas.height = ${size};
        const ctx = canvas.getContext("2d");
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(img, 0, 0, ${size}, ${size});
        resolve(canvas.toDataURL("image/png"));
      };
      img.onerror = () => reject(new Error("svg failed to load"));
      img.src = ${JSON.stringify(url)};
    })
  `);
  return Buffer.from(dataUrl.split(",")[1], "base64");
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { offscreen: true } });
  await win.loadURL("data:text/html,<html><body></body></html>");
  fs.mkdirSync(ICONS, { recursive: true });
  fs.mkdirSync(path.join(ROOT, "build"), { recursive: true });
  for (const job of JOBS) {
    fs.writeFileSync(job.out, await render(win, job.svg, job.size));
    console.log(`${path.relative(ROOT, job.out)} ${job.size}px`);
  }
  app.quit();
});
