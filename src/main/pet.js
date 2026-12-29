"use strict";

// The desktop pet: a small 3D cat in a window of its own that follows the cursor.
// Clicks go through it, it never takes the keyboard, and it reads nothing but the
// cursor's position. It is away while someone else is viewing this computer.

const { screen } = require("electron");
const log = require("./log");
const motion = require("./pet-motion");
const windows = require("./windows");

const TICK_MS = { walk: 16, sit: 50, sleep: 200 };
// "looking" lasts as long as the attempt; the others pass.
const MOOD_MS = { happy: 5000, sad: 8000 };

class Pet {
  constructor({ test } = {}) {
    this.test = Boolean(test);
    this.win = null;
    this.state = null;
    this.timer = null;
    this.mood = "";
    this.moodUntil = 0;
  }

  setVisible(on) {
    if (on && !this.win) this.open();
    else if (!on && this.win) this.close();
  }

  setMood(mood) {
    this.mood = mood || "";
    this.moodUntil = MOOD_MS[mood] ? Date.now() + MOOD_MS[mood] : 0;
  }

  open() {
    const cursor = screen.getCursorScreenPoint();
    this.state = motion.start(cursor, screen.getDisplayNearestPoint(cursor).workArea, Date.now());
    const win = windows.create({
      page: ["pet", "pet.html"],
      preload: "pet.js",
      test: this.test,
      ...this.bounds(),
      frame: false,
      transparent: true,
      backgroundColor: "#00000000",
      hasShadow: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      focusable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      title: "Jangkau pet",
      webPreferences: { backgroundThrottling: false }
    });
    this.win = win;
    win.setIgnoreMouseEvents(true);
    win.setAlwaysOnTop(true, "floating");
    win.setContentProtection(!this.test);
    if (process.platform === "darwin") win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
    win.once("ready-to-show", () => {
      if (this.win !== win) return;
      if (!this.test) win.showInactive();
      this.tick(Date.now());
    });
    win.webContents.on("render-process-gone", (event, details) => {
      log.warn(`pet window gone: ${details.reason}`);
      if (this.win === win) this.close();
    });
    win.on("closed", () => {
      if (this.win === win) this.stop();
    });
  }

  close() {
    const win = this.win;
    this.stop();
    if (win && !win.isDestroyed()) win.destroy();
  }

  stop() {
    clearTimeout(this.timer);
    this.win = null;
    this.state = null;
  }

  bounds() {
    const { size } = motion.PET;
    return { x: Math.round(this.state.x - size / 2), y: Math.round(this.state.y - size / 2), width: size, height: size };
  }

  tick(last) {
    const win = this.win;
    if (!win || win.isDestroyed()) return;
    const now = Date.now();
    if (this.moodUntil && now > this.moodUntil) this.setMood("");
    const cursor = screen.getCursorScreenPoint();
    const area = screen.getDisplayNearestPoint(cursor).workArea;
    const before = this.state;
    // After a pause (a sleeping computer) take one ordinary step, not one huge one.
    this.state = motion.step(before, cursor, area, now, Math.min(0.1, (now - last) / 1000));
    if (this.state.x !== before.x || this.state.y !== before.y) win.setBounds(this.bounds());
    const { x, y, mode, dx, dy, speed } = this.state;
    win.webContents.send("pet:state", { mode, mood: this.mood, dx, dy, speed, lookX: cursor.x - x, lookY: cursor.y - y });
    this.timer = setTimeout(() => this.tick(now), TICK_MS[mode]);
  }
}

module.exports = { Pet };
