"use strict";

const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { InputInjector, STUCK_KEY_MS } = require("../../src/main/input");

function injector(platform, toScreenPoint) {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "jangkau-input-")), "log.txt");
  const injectorInstance = new InputInjector({ platform, helperPath: "/nonexistent", fakeLogFile: file, toScreenPoint });
  const lines = () => (fs.existsSync(file) ? fs.readFileSync(file, "utf8").trim().split("\n") : []);
  return { injector: injectorInstance, lines };
}

const BOUNDS = { x: 100, y: 50, width: 1001, height: 501 };

test("pointer positions map from 0..1 into the display bounds", () => {
  const { injector: input, lines } = injector("darwin");
  input.handle({ a: "move", x: 0, y: 0 }, BOUNDS);
  input.handle({ a: "move", x: 1, y: 1 }, BOUNDS);
  input.handle({ a: "move", x: 0.5, y: 0.5 }, BOUNDS);
  assert.deepEqual(lines(), ["M 100 50", "M 1100 550", "M 600 300"]);
});

test("out-of-range and garbage input is clamped or dropped", () => {
  const { injector: input, lines } = injector("darwin");
  input.handle({ a: "move", x: 5, y: -3 }, BOUNDS);
  input.handle({ a: "move", x: "nope", y: 0 }, BOUNDS);
  input.handle({ a: "explode" }, BOUNDS);
  input.handle(null, BOUNDS);
  input.handle({ a: "down", b: 9, x: 0, y: 0 }, BOUNDS);
  assert.deepEqual(lines(), ["M 1100 50", "D 0 100 50"]);
});

test("Windows converts to physical pixels and sends extended keys", () => {
  const { injector: input, lines } = injector("win32", (p) => ({ x: p.x * 1.5, y: p.y * 1.5 }));
  input.handle({ a: "move", x: 0, y: 0 }, BOUNDS);
  input.handle({ a: "key", code: "ArrowUp", down: true }, BOUNDS);
  input.handle({ a: "key", code: "KeyA", down: false }, BOUNDS);
  assert.deepEqual(lines(), ["M 150 75", "K 38 1 1", "K 65 0 0"]);
});

test("wheel: pixels on macOS, accumulated 120-per-notch units on Windows", () => {
  const mac = injector("darwin");
  mac.injector.handle({ a: "wheel", dx: 0, dy: 100 }, BOUNDS);
  assert.deepEqual(mac.lines(), ["W 0 -100"]);
  const win = injector("win32", (p) => p);
  win.injector.handle({ a: "wheel", dx: 0, dy: 0.5 }, BOUNDS);
  win.injector.handle({ a: "wheel", dx: 0, dy: 100 }, BOUNDS);
  assert.deepEqual(win.lines(), ["W 0 -120"]);
});

test("releaseAll asks the helper to let go of everything", () => {
  const { injector: input, lines } = injector("darwin");
  input.releaseAll();
  assert.deepEqual(lines(), ["R"]);
});

test("a key with no key-up or repeat is released after STUCK_KEY_MS", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { injector: i, lines } = injector("darwin");
  i.handle({ a: "key", code: "Enter", down: true });
  t.mock.timers.tick(STUCK_KEY_MS - 1);
  assert.deepStrictEqual(lines(), ["K 36 1"]);
  t.mock.timers.tick(1);
  assert.deepStrictEqual(lines(), ["K 36 1", "K 36 0"]);
});

test("repeats keep a held key down; its key-up cancels the timer", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { injector: i, lines } = injector("darwin");
  i.handle({ a: "key", code: "Backspace", down: true });
  t.mock.timers.tick(STUCK_KEY_MS - 100);
  i.handle({ a: "key", code: "Backspace", down: true });
  t.mock.timers.tick(STUCK_KEY_MS - 100);
  i.handle({ a: "key", code: "Backspace", down: false });
  t.mock.timers.tick(STUCK_KEY_MS * 2);
  assert.deepStrictEqual(lines(), ["K 51 1", "K 51 1", "K 51 0"]);
});

test("held modifiers are not released by the timer, and releaseAll clears pending timers", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { injector: i, lines } = injector("win32");
  i.handle({ a: "key", code: "ShiftLeft", down: true });
  i.handle({ a: "key", code: "KeyA", down: true });
  i.releaseAll();
  t.mock.timers.tick(STUCK_KEY_MS * 2);
  assert.deepStrictEqual(lines(), ["K 160 1 0", "K 65 1 0", "R"]);
});

test("a move from a viewer that no longer holds the button lets go of it first", () => {
  const { injector: input, lines } = injector("darwin");
  input.handle({ a: "down", b: 0, x: 0, y: 0 }, BOUNDS);
  input.handle({ a: "move", x: 0.5, y: 0.5, bs: 1 }, BOUNDS);
  input.handle({ a: "move", x: 1, y: 1, bs: 0 }, BOUNDS);
  input.handle({ a: "move", x: 0.5, y: 0.5, bs: 0 }, BOUNDS);
  assert.deepStrictEqual(lines(), ["D 0 100 50", "M 600 300", "U 0 1100 550", "M 1100 550", "M 600 300"]);
});

test("moves without a button state, or after a normal release, release nothing", () => {
  const { injector: input, lines } = injector("darwin");
  input.handle({ a: "down", b: 2, x: 0, y: 0 }, BOUNDS);
  input.handle({ a: "move", x: 1, y: 1 }, BOUNDS);
  input.handle({ a: "move", x: 1, y: 1, bs: 2 }, BOUNDS);
  input.handle({ a: "up", b: 2, x: 1, y: 1 }, BOUNDS);
  input.handle({ a: "move", x: 0, y: 0, bs: 0 }, BOUNDS);
  assert.deepStrictEqual(lines(), ["D 2 100 50", "M 1100 550", "M 1100 550", "U 2 1100 550", "M 100 50"]);
});

test("releaseAll forgets held buttons, so no second release follows", () => {
  const { injector: input, lines } = injector("darwin");
  input.handle({ a: "down", b: 0, x: 0, y: 0 }, BOUNDS);
  input.releaseAll();
  input.handle({ a: "move", x: 0, y: 0, bs: 0 }, BOUNDS);
  assert.deepStrictEqual(lines(), ["D 0 100 50", "R", "M 100 50"]);
});

test("the viewer's click count goes to the helper with each press", () => {
  const { injector: input, lines } = injector("darwin");
  input.handle({ a: "down", b: 0, n: 2, x: 0, y: 0 }, BOUNDS);
  input.handle({ a: "up", b: 0, n: 2, x: 0, y: 0 }, BOUNDS);
  input.handle({ a: "down", b: 0, n: 0, x: 0, y: 0 }, BOUNDS);
  input.handle({ a: "up", b: 0, n: "3", x: 0, y: 0 }, BOUNDS);
  input.handle({ a: "down", b: 2, n: 12, x: 0, y: 0 }, BOUNDS);
  assert.deepStrictEqual(lines(), ["D 0 100 50 2", "U 0 100 50 2", "D 0 100 50", "U 0 100 50", "D 2 100 50"]);
});
