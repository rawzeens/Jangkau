"use strict";

// Renders every icon from the SVG sources below. Run with: npm run icons
//   build/icon.png                    app icon (electron-builder makes .icns and .ico from it)
//   src/renderer/icons/mark.svg       small mark used inside the app
//   src/renderer/icons/tray*.png      menu bar (macOS template) and tray (Windows) icons

const fs = require("fs");
const path = require("path");
const { app, BrowserWindow } = require("electron");

const ROOT = path.join(__dirname, "..");
const ICONS = path.join(ROOT, "src", "renderer", "icons");
const PAPER = "#ffffff";
const INK = "#000000";
const MARKER = "#ffe03a";
const RED = "#d0180d";

// The mark is the J of a Jangkau ID as the app sets it: heavy ink over a stroke of
// marker. Drawn on a 1024 grid; the stem is 140 wide, the bowl a half circle.
const J = "M602 230 H742 V564 A230 230 0 0 1 282 564 H422 A90 90 0 0 0 602 564 Z";
const STROKE = '<rect x="150" y="512" width="724" height="236" fill="' + MARKER + '"/>';

function appIcon(padding) {
  const inset = padding ? 100 : 0;
  const size = 1024 - inset * 2;
  const radius = padding ? 185 : 230;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">
  <rect x="${inset + 4}" y="${inset + 4}" width="${size - 8}" height="${size - 8}" rx="${radius}" fill="${PAPER}" stroke="#d6d6d6" stroke-width="8"/>
  <g transform="translate(${inset} ${inset}) scale(${size / 1024})">
    ${STROKE}
    <path d="${J}" fill="${INK}"/>
  </g>
</svg>`;
}

// Menu bar glyph: black on transparent, macOS tints it for light and dark bars.
// The J fills the height; a session in progress adds a square in its empty corner.
function trayTemplate(active) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="190 190 640 640">
  <path d="${J}" fill="#000"/>
  ${active ? '<rect x="282" y="230" width="190" height="190" rx="20" fill="#000"/>' : ""}
</svg>`;
}

// Windows tray: the app icon at 32 px, with a red square while a session runs.
function trayColor(active) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">
  <rect x="16" y="16" width="992" height="992" rx="160" fill="${PAPER}" stroke="#bdbdbd" stroke-width="32"/>
  ${STROKE}
  <path d="${J}" fill="${INK}"/>
  ${active ? `<rect x="40" y="40" width="360" height="360" rx="60" fill="${RED}" stroke="${PAPER}" stroke-width="48"/>` : ""}
</svg>`;
}

const JOBS = [
  { svg: appIcon(true), size: 1024, out: path.join(ROOT, "build", "icon.png") },
  { svg: appIcon(false), size: 256, out: path.join(ICONS, "app.png") },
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
  fs.writeFileSync(path.join(ICONS, "mark.svg"), `${appIcon(false)}\n`);
  for (const job of JOBS) {
    fs.writeFileSync(job.out, await render(win, job.svg, job.size));
    console.log(`${path.relative(ROOT, job.out)} ${job.size}px`);
  }
  app.quit();
});
