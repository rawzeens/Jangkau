"use strict";

// KeyboardEvent.code (physical key) → native key codes.
// win: [virtual-key code, extended-key flag]   mac: CGKeyCode (kVK_*)

const WIN = {};
const MAC = {};

function add(code, win, winExtended, mac) {
  if (win !== null) WIN[code] = [win, winExtended ? 1 : 0];
  if (mac !== null) MAC[code] = mac;
}

const LETTERS_MAC = {
  A: 0x00, B: 0x0b, C: 0x08, D: 0x02, E: 0x0e, F: 0x03, G: 0x05, H: 0x04, I: 0x22,
  J: 0x26, K: 0x28, L: 0x25, M: 0x2e, N: 0x2d, O: 0x1f, P: 0x23, Q: 0x0c, R: 0x0f,
  S: 0x01, T: 0x11, U: 0x20, V: 0x09, W: 0x0d, X: 0x07, Y: 0x10, Z: 0x06
};
for (const [letter, mac] of Object.entries(LETTERS_MAC)) {
  add(`Key${letter}`, letter.charCodeAt(0), false, mac);
}

const DIGITS_MAC = [0x1d, 0x12, 0x13, 0x14, 0x15, 0x17, 0x16, 0x1a, 0x1c, 0x19];
DIGITS_MAC.forEach((mac, digit) => add(`Digit${digit}`, 0x30 + digit, false, mac));

const NUMPAD_MAC = [0x52, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5b, 0x5c];
NUMPAD_MAC.forEach((mac, digit) => add(`Numpad${digit}`, 0x60 + digit, false, mac));

const F_MAC = [0x7a, 0x78, 0x63, 0x76, 0x60, 0x61, 0x62, 0x64, 0x65, 0x6d, 0x67, 0x6f, 0x69, 0x6b, 0x71, 0x6a, 0x40, 0x4f, 0x50, 0x5a];
for (let n = 1; n <= 24; n += 1) {
  add(`F${n}`, 0x6f + n, false, n <= F_MAC.length ? F_MAC[n - 1] : null);
}

//    code              win   ext    mac
add("Enter",            0x0d, false, 0x24);
add("Escape",           0x1b, false, 0x35);
add("Backspace",        0x08, false, 0x33);
add("Tab",              0x09, false, 0x30);
add("Space",            0x20, false, 0x31);
add("Minus",            0xbd, false, 0x1b);
add("Equal",            0xbb, false, 0x18);
add("BracketLeft",      0xdb, false, 0x21);
add("BracketRight",     0xdd, false, 0x1e);
add("Backslash",        0xdc, false, 0x2a);
add("IntlBackslash",    0xe2, false, 0x0a);
add("Semicolon",        0xba, false, 0x29);
add("Quote",            0xde, false, 0x27);
add("Backquote",        0xc0, false, 0x32);
add("Comma",            0xbc, false, 0x2b);
add("Period",           0xbe, false, 0x2f);
add("Slash",            0xbf, false, 0x2c);
add("IntlRo",           0xc1, false, 0x5e);
add("IntlYen",          0xdc, false, 0x5d);
add("CapsLock",         0x14, false, 0x39);
add("PrintScreen",      0x2c, true,  0x69);
add("ScrollLock",       0x91, false, 0x6b);
add("Pause",            0x13, false, 0x71);
add("Insert",           0x2d, true,  0x72);
add("Home",             0x24, true,  0x73);
add("PageUp",           0x21, true,  0x74);
add("Delete",           0x2e, true,  0x75);
add("End",              0x23, true,  0x77);
add("PageDown",         0x22, true,  0x79);
add("ArrowLeft",        0x25, true,  0x7b);
add("ArrowRight",       0x27, true,  0x7c);
add("ArrowDown",        0x28, true,  0x7d);
add("ArrowUp",          0x26, true,  0x7e);
add("NumLock",          0x90, true,  0x47);
add("NumpadDivide",     0x6f, true,  0x4b);
add("NumpadMultiply",   0x6a, false, 0x43);
add("NumpadSubtract",   0x6d, false, 0x4e);
add("NumpadAdd",        0x6b, false, 0x45);
add("NumpadEnter",      0x0d, true,  0x4c);
add("NumpadDecimal",    0x6e, false, 0x41);
add("NumpadEqual",      0x0c, false, 0x51);
add("ContextMenu",      0x5d, true,  0x6e);
add("ShiftLeft",        0xa0, false, 0x38);
add("ShiftRight",       0xa1, false, 0x3c);
add("ControlLeft",      0xa2, false, 0x3b);
add("ControlRight",     0xa3, true,  0x3e);
add("AltLeft",          0xa4, false, 0x3a);
add("AltRight",         0xa5, true,  0x3d);
add("MetaLeft",         0x5b, true,  0x37);
add("MetaRight",        0x5c, true,  0x36);
add("AudioVolumeMute",  0xad, true,  0x4a);
add("AudioVolumeDown",  0xae, true,  0x49);
add("AudioVolumeUp",    0xaf, true,  0x48);
add("MediaTrackNext",   0xb0, true,  null);
add("MediaTrackPrevious", 0xb1, true, null);
add("MediaStop",        0xb2, true,  null);
add("MediaPlayPause",   0xb3, true,  null);
add("Lang1",            0x15, false, 0x68);
add("Lang2",            0x19, false, 0x66);

function lookup(platform, code) {
  if (typeof code !== "string") return null;
  if (platform === "win32") return WIN[code] || null;
  if (platform === "darwin") return MAC[code] === undefined ? null : MAC[code];
  return null;
}

module.exports = { WIN, MAC, lookup };
