"use strict";

const test = require("node:test");
const assert = require("node:assert");
const { CHECK_MS, sameWarnings, sessionWarnings } = require("../../src/main/session-warnings");

const mac = (screen, accessibility) => ({ needed: true, screen, accessibility });

test("a Mac without Accessibility warns only while the viewer has control", () => {
  const perm = mac("granted", "denied");
  assert.deepStrictEqual(sessionWarnings({ perm, control: true, inputSupported: true }), ["input-permission"]);
  assert.deepStrictEqual(sessionWarnings({ perm, control: false, inputSupported: true }), []);
});

test("allowing Accessibility during a session clears its warning", () => {
  const before = sessionWarnings({ perm: mac("granted", "denied"), control: true, inputSupported: true });
  const after = sessionWarnings({ perm: mac("granted", "granted"), control: true, inputSupported: true });
  assert.deepStrictEqual(after, []);
  assert.strictEqual(sameWarnings(before, after), false);
});

test("Screen Recording that is not granted warns, whatever its status says", () => {
  for (const status of ["denied", "not-determined", "restricted", "unknown"]) {
    assert.deepStrictEqual(sessionWarnings({ perm: mac(status, "granted"), control: true, inputSupported: true }), ["screen-permission"]);
  }
});

test("Windows needs no permission, but a missing input helper still warns", () => {
  const perm = { needed: false, screen: "granted", accessibility: "granted" };
  assert.deepStrictEqual(sessionWarnings({ perm, control: true, inputSupported: true }), []);
  assert.deepStrictEqual(sessionWarnings({ perm, control: true, inputSupported: false }), ["input-unavailable"]);
});

test("test runs with fake capture and fake input skip the permission warnings", () => {
  const perm = mac("denied", "denied");
  assert.deepStrictEqual(sessionWarnings({ perm, control: true, inputSupported: true, fakeCapture: true, fakeInput: true }), []);
});

test("sameWarnings compares order and content and rejects non-lists", () => {
  assert.strictEqual(sameWarnings([], []), true);
  assert.strictEqual(sameWarnings(["screen-permission", "input-permission"], ["screen-permission", "input-permission"]), true);
  assert.strictEqual(sameWarnings(["screen-permission"], ["input-permission"]), false);
  assert.strictEqual(sameWarnings(undefined, []), false);
  assert.ok(CHECK_MS > 0 && CHECK_MS <= 5000);
});
