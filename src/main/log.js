"use strict";

const fs = require("fs");
const path = require("path");

const MAX_BYTES = 1024 * 1024;
let logFile = null;

function init(dir) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    logFile = path.join(dir, "jangkau.log");
    const stat = fs.existsSync(logFile) ? fs.statSync(logFile) : null;
    if (stat && stat.size > MAX_BYTES) {
      fs.renameSync(logFile, path.join(dir, "jangkau.old.log"));
    }
  } catch {
    logFile = null;
  }
}

function write(level, parts) {
  const text = parts
    .map((part) => (part instanceof Error ? part.stack || part.message : typeof part === "string" ? part : JSON.stringify(part)))
    .join(" ");
  const line = `${new Date().toISOString()} ${level} ${text}`;
  if (level === "ERROR") console.error(line);
  else console.log(line);
  if (!logFile) return;
  try {
    fs.appendFileSync(logFile, `${line}\n`);
  } catch {}
}

module.exports = {
  init,
  dir: () => (logFile ? path.dirname(logFile) : null),
  info: (...parts) => write("INFO", parts),
  warn: (...parts) => write("WARN", parts),
  error: (...parts) => write("ERROR", parts)
};
