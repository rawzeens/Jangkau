"use strict";

// What the viewer is told about this computer: a missing macOS privacy permission,
// or no way to turn remote input into real input. Checked when a session starts and
// again every few seconds after, because the person at this Mac often allows Screen
// Recording or Accessibility only once someone has connected, or takes it away.

const CHECK_MS = 2000;

function sessionWarnings({ perm, control, inputSupported, fakeCapture = false, fakeInput = false }) {
  const warnings = [];
  if (perm.needed && !fakeCapture && perm.screen !== "granted") warnings.push("screen-permission");
  if (control && perm.needed && !fakeInput && perm.accessibility !== "granted") warnings.push("input-permission");
  if (control && !inputSupported) warnings.push("input-unavailable");
  return warnings;
}

function sameWarnings(a, b) {
  return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((warning, i) => warning === b[i]);
}

module.exports = { CHECK_MS, sessionWarnings, sameWarnings };
