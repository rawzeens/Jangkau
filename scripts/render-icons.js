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
const BLUE = "#1f4fff";
const RED = "#ff3b30";

const ARROW = "M560 462 L560 800 L648 718 L706 842 L780 808 L720 688 L828 688 Z";
const SCREEN = '<rect x="236" y="268" width="468" height="330" rx="30" fill="none" stroke="#fff" stroke-width="46"/>';

function appIcon(padding) {
  const inset = padding ? 100 : 0;
  const size = 1024 - inset * 2;
  const radius = padding ? 185 : 230;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">
  <rect x="${inset}" y="${inset}" width="${size}" height="${size}" rx="${radius}" fill="${BLUE}"/>
  ${SCREEN}
  <path d="${ARROW}" fill="#fff" stroke="${BLUE}" stroke-width="64" stroke-linejoin="round" paint-order="stroke fill"/>
</svg>`;
}

// Menu bar glyph: black on transparent, macOS tints it for light and dark bars.
function trayTemplate(active) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 36 36">
  <rect x="3" y="6" width="24" height="17" rx="2.5" fill="none" stroke="#000" stroke-width="3"/>
  <path d="M17 15 L17 31 L21 27 L24 33 L27 31.5 L24 25.5 L29.5 25.5 Z" fill="#000" stroke="#000" stroke-width="1" stroke-linejoin="round"/>
  ${active ? '<rect x="27" y="1" width="8" height="8" rx="1" fill="#000"/>' : ""}
</svg>`;
}

function trayColor(active) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">
  <rect x="0" y="0" width="32" height="32" rx="6" fill="${BLUE}"/>
  <rect x="5" y="7" width="17" height="12" rx="2" fill="none" stroke="#fff" stroke-width="2.6"/>
  <path d="M15 14 L15 27 L18.4 23.8 L20.8 28.6 L23.2 27.4 L20.8 22.6 L25.4 22.6 Z" fill="#fff" stroke="${BLUE}" stroke-width="1.4" stroke-linejoin="round"/>
  ${active ? `<rect x="22" y="0" width="10" height="10" rx="2" fill="${RED}" stroke="#fff" stroke-width="1.5"/>` : ""}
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
