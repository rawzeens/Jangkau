"use strict";

const test = require("node:test");
const assert = require("node:assert");
const keymap = require("../../src/main/input/keymap");

const COMMON = [
  "KeyA", "KeyZ", "Digit0", "Digit9", "Enter", "Escape", "Backspace", "Tab", "Space",
  "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown", "Delete",
  "ShiftLeft", "ShiftRight", "ControlLeft", "ControlRight", "AltLeft", "AltRight", "MetaLeft", "MetaRight",
  "F1", "F12", "Minus", "Equal", "BracketLeft", "BracketRight", "Backslash", "Semicolon", "Quote",
  "Backquote", "Comma", "Period", "Slash", "CapsLock", "Numpad0", "Numpad9", "NumpadEnter", "NumpadAdd"
];

test("every common key maps on Windows and macOS", () => {
  for (const code of COMMON) {
    assert.ok(Array.isArray(keymap.lookup("win32", code)), `win32 ${code}`);
    assert.notEqual(keymap.lookup("darwin", code), null, `darwin ${code}`);
  }
});

test("spot checks against the platform tables", () => {
  assert.deepEqual(keymap.lookup("win32", "KeyA"), [0x41, 0]);
  assert.deepEqual(keymap.lookup("win32", "ArrowUp"), [0x26, 1]);
  assert.deepEqual(keymap.lookup("win32", "F1"), [0x70, 0]);
  assert.equal(keymap.lookup("darwin", "KeyA"), 0x00);
  assert.equal(keymap.lookup("darwin", "Enter"), 0x24);
  assert.equal(keymap.lookup("darwin", "MetaLeft"), 0x37);
  assert.equal(keymap.lookup("darwin", "F1"), 0x7a);
});

test("unknown codes and platforms map to nothing", () => {
  assert.equal(keymap.lookup("win32", "NotAKey"), null);
  assert.equal(keymap.lookup("linux", "KeyA"), null);
  assert.equal(keymap.lookup("darwin", 42), null);
});
