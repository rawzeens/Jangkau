"use strict";

// The clipboard as Jangkau shares it: copied files, plain text or a picture.
// Electron's clipboard is asynchronous, so everything here returns a promise.

const crypto = require("crypto");
const fs = require("fs");
const { execFile } = require("child_process");
const { fileURLToPath, pathToFileURL } = require("url");

const MAX_TEXT_CHARS = 1024 * 1024;
const MAX_IMAGE_BYTES = 25 * 1024 * 1024;
const MAX_FILES = 20;

const osFormat = (name) => `electron application/osclipboard;format="${name}"`;
const MAC_FILES = osFormat("NSFilenamesPboardType");

const XML = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&apos;": "'" };
const escapeXml = (text) => text.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);

// The file list a Mac keeps on the pasteboard is a small XML property list.
function parsePlistPaths(xml) {
  return [...String(xml).matchAll(/<string>([\s\S]*?)<\/string>/g)].map((m) => m[1].replace(/&(amp|lt|gt|quot|apos);/g, (e) => XML[e]));
}

function plistPaths(paths) {
  return `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><array>${paths.map((p) => `<string>${escapeXml(p)}</string>`).join("")}</array></plist>`;
}

function parseUriList(list) {
  const paths = [];
  for (const line of String(list).split(/\r?\n/)) {
    if (!line.startsWith("file:")) continue;
    try {
      paths.push(fileURLToPath(line.trim()));
    } catch {}
  }
  return paths;
}

// Changes when the content does.
function signature(content) {
  if (!content) return "";
  const data = content.kind === "files" ? content.paths.join("\n") : content.kind === "text" ? content.text : content.png;
  return `${content.kind}:${crypto.createHash("sha1").update(data).digest("hex")}`;
}

function systemClipboard(platform = process.platform) {
  const { clipboard, ClipboardItem } = require("electron");

  async function typed(items, type) {
    const item = items.find((i) => i.types.includes(type));
    if (!item) return null;
    return Buffer.from(await (await item.getType(type)).arrayBuffer());
  }

  return {
    async read() {
      const items = await clipboard.read();
      // Files first: a copied file also puts its name and icon on the clipboard.
      const mac = platform === "darwin" ? await typed(items, MAC_FILES) : null;
      const list = mac ? null : await typed(items, "text/uri-list");
      const paths = mac ? parsePlistPaths(mac.toString("utf8")) : list ? parseUriList(list.toString("utf8")) : [];
      if (paths.length) return { kind: "files", paths };
      const text = await clipboard.readText();
      if (text) return text.length <= MAX_TEXT_CHARS ? { kind: "text", text } : null;
      const png = await typed(items, "image/png");
      return png && png.length && png.length <= MAX_IMAGE_BYTES ? { kind: "image", png } : null;
    },

    async write(content) {
      if (content.kind === "text") return clipboard.writeText(content.text);
      if (content.kind === "image") {
        return clipboard.write([new ClipboardItem({ "image/png": new Blob([content.png], { type: "image/png" }) })]);
      }
      if (platform === "win32") {
        // Electron cannot write a Windows file list. The paths travel in the
        // environment, so no file name is ever read as part of the command.
        return new Promise((resolve, reject) => {
          execFile(
            "powershell.exe",
            ["-NoProfile", "-NonInteractive", "-Command", 'Set-Clipboard -LiteralPath ($env:JANGKAU_FILES -split "`n")'],
            { windowsHide: true, env: { ...process.env, JANGKAU_FILES: content.paths.join("\n") } },
            (error) => (error ? reject(error) : resolve())
          );
        });
      }
      const [type, data] = platform === "darwin"
        ? [MAC_FILES, plistPaths(content.paths)]
        : ["text/uri-list", content.paths.map((p) => pathToFileURL(p).href).join("\r\n")];
      return clipboard.write([new ClipboardItem({ [type]: new Blob([data]) })]);
    }
  };
}

// Test only: a clipboard of its own, so tests never touch the real one.
function memoryClipboard() {
  let content = null;
  return {
    read: async () => content,
    write: async (next) => {
      content = next;
    }
  };
}

// Watches one clipboard for one session. Reads and writes run one after another,
// so what was just written is never taken for something newly copied.
function watchClipboard(clip, onChange, { interval = 700, sendCurrent = false, onError = () => {} } = {}) {
  let last = null;
  let queue = Promise.resolve();
  let stopped = false;
  const run = (task) => {
    queue = queue.then(() => (stopped ? undefined : task())).catch(onError);
    return queue;
  };
  const check = () =>
    run(async () => {
      const content = await clip.read();
      const next = signature(content);
      if (next === last) return;
      last = next;
      if (content) await onChange(content);
    });
  if (!sendCurrent) {
    run(async () => {
      last = signature(await clip.read());
    });
  }
  const timer = setInterval(check, interval);
  return {
    check,
    write: (content) =>
      run(async () => {
        await clip.write(content);
        // Read back: the system may store a picture or text a little differently.
        last = signature(await clip.read());
      }),
    stop() {
      stopped = true;
      clearInterval(timer);
    }
  };
}

// The copied files that can be sent: ordinary files only, not folders.
function sendableFiles(paths) {
  const files = [];
  for (const file of paths.slice(0, MAX_FILES)) {
    try {
      const stat = fs.statSync(file);
      if (stat.isFile()) files.push({ path: file, size: stat.size });
    } catch {}
  }
  return files;
}

module.exports = {
  MAX_FILES,
  MAX_IMAGE_BYTES,
  MAX_TEXT_CHARS,
  memoryClipboard,
  parsePlistPaths,
  parseUriList,
  plistPaths,
  sendableFiles,
  signature,
  systemClipboard,
  watchClipboard
};
