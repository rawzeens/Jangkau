"use strict";

// Remote input reaches the OS through a small long-lived helper process that reads
// one command per line on stdin:
//   M x y          move pointer          D b x y [n] / U b x y [n]   button down / up (0 left, 1 middle, 2 right),
//                                        n = clicks in a row as counted on the viewer
//   W dx dy        scroll (see below)    K code down [ext]   key down (1) / up (0)
//   R              release every key and button the helper pressed
// A move may carry `bs`, the buttons the viewer really holds (1 left, 2 right, 4 middle):
// a button pressed here that the viewer no longer holds lost its release and is let go.
// macOS: native/mac/JangkauInput.swift (CGEvent). Windows: native/windows/input.ps1 (SendInput).

const fs = require("fs");
const path = require("path");
const readline = require("readline");
const { spawn } = require("child_process");
const keymap = require("./keymap");
const log = require("../log");

const WHEEL_STEP = 1.2; // Windows: 120 wheel units per notch ≈ 100 CSS pixels
const BUTTON_BITS = { 0: 1, 1: 4, 2: 2 };

// A key held longer than this without a repeat from the viewer is let go: a lost
// key-up must not leave Enter (or anything else) pressed on this computer.
// Viewers repeat a held key well within this (macOS at most every 1.8 s, Windows 1 s).
const STUCK_KEY_MS = 2000;
// Modifiers don't repeat while held, and holding Shift or ⌘ during a drag is normal.
const MODIFIER_CODES = new Set([
  "ShiftLeft", "ShiftRight", "ControlLeft", "ControlRight", "AltLeft", "AltRight",
  "MetaLeft", "MetaRight", "CapsLock", "Fn", "FnLock"
]);

function clamp01(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return null;
  return Math.max(0, Math.min(1, number));
}

class InputInjector {
  constructor({ platform = process.platform, helperPath, fakeLogFile = null, toScreenPoint = null }) {
    this.platform = platform;
    this.helperPath = helperPath;
    this.fakeLogFile = fakeLogFile;
    this.toScreenPoint = toScreenPoint;
    this.proc = null;
    this.ready = false;
    this.queue = [];
    this.wheelRest = { x: 0, y: 0 };
    this.lastError = "";
    this.keyTimers = new Map();
    this.buttons = new Set();
  }

  supported() {
    if (this.fakeLogFile) return true;
    return (this.platform === "darwin" || this.platform === "win32") && fs.existsSync(this.helperPath);
  }

  start() {
    if (this.fakeLogFile || this.proc) return;
    if (!this.supported()) {
      // Tried again with every command: say it once, not for every mouse move.
      const error = `input helper missing at ${this.helperPath}`;
      if (this.lastError !== error) log.error(error);
      this.lastError = error;
      return;
    }
    const proc = this.platform === "win32"
      ? spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", this.helperPath], {
          windowsHide: true,
          stdio: ["pipe", "pipe", "pipe"]
        })
      : spawn(this.helperPath, [], { stdio: ["pipe", "pipe", "pipe"] });
    this.proc = proc;
    this.ready = false;

    readline.createInterface({ input: proc.stdout }).on("line", (line) => {
      if (line.startsWith("READY")) {
        this.ready = true;
        const pending = this.queue.splice(0);
        pending.forEach((command) => this.write(command));
        log.info(`input helper ready (${line.trim()})`);
      } else if (line.startsWith("ERR")) {
        this.lastError = line.slice(4).trim();
        log.warn(`input helper: ${this.lastError}`);
      }
    });
    readline.createInterface({ input: proc.stderr }).on("line", (line) => log.warn(`input helper stderr: ${line}`));
    proc.on("error", (error) => {
      this.lastError = error.message;
      log.error("input helper failed to start", error);
    });
    proc.on("exit", (code) => {
      if (this.proc === proc) {
        this.proc = null;
        this.ready = false;
        this.queue = [];
      }
      log.info(`input helper exited (${code})`);
    });
    // A dying helper must not take the app down through an EPIPE on stdin.
    proc.stdin.on("error", () => {});
  }

  stop() {
    this.clearKeyTimers();
    if (!this.proc) return;
    try {
      this.proc.stdin.end("R\n");
    } catch {}
    const proc = this.proc;
    setTimeout(() => {
      try {
        proc.kill();
      } catch {}
    }, 500);
    this.proc = null;
    this.ready = false;
  }

  write(command) {
    if (this.fakeLogFile) {
      fs.appendFileSync(this.fakeLogFile, `${command}\n`);
      return;
    }
    if (!this.proc) this.start();
    if (!this.proc) return;
    if (!this.ready) {
      // Before the helper is ready only the newest pointer position matters.
      if (command.startsWith("M ") && this.queue.length && this.queue[this.queue.length - 1].startsWith("M ")) {
        this.queue[this.queue.length - 1] = command;
      } else if (this.queue.length < 256) {
        this.queue.push(command);
      }
      return;
    }
    try {
      this.proc.stdin.write(`${command}\n`);
    } catch (error) {
      this.lastError = error.message;
    }
  }

  point(msg, bounds) {
    const nx = clamp01(msg.x);
    const ny = clamp01(msg.y);
    if (nx === null || ny === null || !bounds) return null;
    const dip = {
      x: bounds.x + nx * Math.max(1, bounds.width - 1),
      y: bounds.y + ny * Math.max(1, bounds.height - 1)
    };
    if (this.platform === "win32" && this.toScreenPoint) {
      const physical = this.toScreenPoint(dip);
      return { x: Math.round(physical.x), y: Math.round(physical.y) };
    }
    if (this.platform === "darwin") {
      return { x: Math.round(dip.x * 100) / 100, y: Math.round(dip.y * 100) / 100 };
    }
    return { x: Math.round(dip.x), y: Math.round(dip.y) };
  }

  // msg comes from the remote viewer: never trust its shape.
  handle(msg, bounds) {
    if (!msg || typeof msg !== "object") return;
    switch (msg.a) {
      case "move": {
        const p = this.point(msg, bounds);
        if (!p) break;
        if (Number.isInteger(msg.bs)) {
          for (const button of [...this.buttons]) {
            if (msg.bs & BUTTON_BITS[button]) continue;
            log.warn(`released mouse button ${button}: the viewer no longer holds it`);
            this.buttons.delete(button);
            this.write(`U ${button} ${p.x} ${p.y}`);
          }
        }
        this.write(`M ${p.x} ${p.y}`);
        break;
      }
      case "down":
      case "up": {
        const p = this.point(msg, bounds);
        const button = [0, 1, 2].includes(msg.b) ? msg.b : 0;
        if (!p) break;
        if (msg.a === "down") this.buttons.add(button);
        else this.buttons.delete(button);
        const clicks = Number.isInteger(msg.n) && msg.n >= 1 && msg.n <= 9 ? ` ${msg.n}` : "";
        this.write(`${msg.a === "down" ? "D" : "U"} ${button} ${p.x} ${p.y}${clicks}`);
        break;
      }
      case "wheel": {
        const dx = Math.max(-2400, Math.min(2400, Number(msg.dx) || 0));
        const dy = Math.max(-2400, Math.min(2400, Number(msg.dy) || 0));
        this.wheel(dx, dy);
        break;
      }
      case "key": {
        const mapped = keymap.lookup(this.platform, msg.code);
        if (mapped === null) return;
        const line = (down) => (Array.isArray(mapped) ? `K ${mapped[0]} ${down} ${mapped[1]}` : `K ${mapped} ${down}`);
        this.write(line(msg.down ? 1 : 0));
        this.watchKey(msg.code, Boolean(msg.down), () => this.write(line(0)));
        break;
      }
      default:
        break;
    }
  }

  watchKey(code, down, release) {
    clearTimeout(this.keyTimers.get(code));
    this.keyTimers.delete(code);
    if (!down || MODIFIER_CODES.has(code)) return;
    this.keyTimers.set(
      code,
      setTimeout(() => {
        this.keyTimers.delete(code);
        log.warn(`released ${code}: no key-up or repeat from the viewer for ${STUCK_KEY_MS} ms`);
        release();
      }, STUCK_KEY_MS)
    );
    const timer = this.keyTimers.get(code);
    if (timer && typeof timer.unref === "function") timer.unref();
  }

  clearKeyTimers() {
    for (const timer of this.keyTimers.values()) clearTimeout(timer);
    this.keyTimers.clear();
  }

  // Browsers report wheel motion in CSS pixels, positive = down/right.
  // macOS takes pixel deltas (positive = up/left); Windows takes 120-per-notch units (positive = up/right).
  wheel(dx, dy) {
    if (this.platform === "darwin") {
      const x = Math.round(-dx);
      const y = Math.round(-dy);
      if (x || y) this.write(`W ${x} ${y}`);
      return;
    }
    this.wheelRest.x += dx * WHEEL_STEP;
    this.wheelRest.y += -dy * WHEEL_STEP;
    const x = Math.trunc(this.wheelRest.x);
    const y = Math.trunc(this.wheelRest.y);
    this.wheelRest.x -= x;
    this.wheelRest.y -= y;
    if (x || y) this.write(`W ${x} ${y}`);
  }

  releaseAll() {
    this.clearKeyTimers();
    this.buttons.clear();
    this.wheelRest = { x: 0, y: 0 };
    if (this.fakeLogFile || this.proc) this.write("R");
  }
}

function helperPathFor({ platform, isPackaged, resourcesPath, appRoot }) {
  if (platform === "win32") {
    return isPackaged ? path.join(resourcesPath, "input", "input.ps1") : path.join(appRoot, "native", "windows", "input.ps1");
  }
  return isPackaged ? path.join(resourcesPath, "input", "jangkau-input") : path.join(appRoot, "build", "helper", "jangkau-input");
}

module.exports = { InputInjector, STUCK_KEY_MS, helperPathFor };
