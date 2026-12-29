"use strict";

const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const P = require("../../src/renderer/shared/protocol");

// A real offer from Electron 45 for one video track (VP8 first, as Chromium sends it).
const OFFER = fs.readFileSync(path.join(__dirname, "fixtures", "electron-offer.sdp"), "utf8");

const videoLine = (sdp) => sdp.split("\r\n").find((line) => line.startsWith("m=video "));
const payloads = (sdp) => videoLine(sdp).split(" ").slice(3);
const fmtp = (sdp, pt) => sdp.split("\r\n").filter((line) => line.startsWith(`a=fmtp:${pt} `));

test("tuneVideoSdp puts H.264 first, packetization-mode=1 ahead of mode 0", () => {
  const out = payloads(P.tuneVideoSdp(OFFER, 2000));
  assert.deepStrictEqual(out.slice(0, 7), ["102", "108", "116", "118", "104", "114", "39"]);
  // Everything else keeps its order behind them, VP8 first.
  assert.deepStrictEqual(out.slice(7, 10), ["96", "97", "103"]);
  assert.strictEqual(out.length, payloads(OFFER).length);
});

test("tuneVideoSdp adds the start bitrate to codecs, not to rtx/red/ulpfec", () => {
  const sdp = P.tuneVideoSdp(OFFER, 2000);
  assert.match(fmtp(sdp, 102)[0], /packetization-mode=1;profile-level-id=42001f;x-google-start-bitrate=2000$/);
  // VP8 had no fmtp line; it gets one.
  assert.deepStrictEqual(fmtp(sdp, 96), ["a=fmtp:96 x-google-start-bitrate=2000"]);
  assert.deepStrictEqual(fmtp(sdp, 97), ["a=fmtp:97 apt=96"]);
  for (const line of sdp.split("\r\n")) {
    if (/^a=fmtp:\d+ apt=/.test(line)) assert.doesNotMatch(line, /start-bitrate/);
  }
});

test("tuneVideoSdp keeps the SDP well formed", () => {
  const sdp = P.tuneVideoSdp(OFFER, 2000);
  assert.ok(sdp.endsWith("\r\n"));
  assert.ok(!sdp.includes("\r\n\r\n"), "no empty lines");
  assert.ok(sdp.split("\r\n").filter(Boolean).every((line) => /^[a-z]=/.test(line)));
  // Running it twice changes nothing more.
  assert.strictEqual(P.tuneVideoSdp(sdp, 2000), sdp);
});

test("tuneVideoSdp leaves an SDP without video alone and can skip the bitrate", () => {
  const audioOnly = "v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=rtpmap:111 opus/48000/2\r\n";
  assert.strictEqual(P.tuneVideoSdp(audioOnly, 2000), audioOnly);
  assert.doesNotMatch(P.tuneVideoSdp(OFFER, 0), /x-google-start-bitrate/);
});

test("startKbps follows the quality preset and stays at or below 3000", () => {
  assert.strictEqual(P.startKbps("low"), 600);
  assert.strictEqual(P.startKbps("balanced"), 3000);
  assert.strictEqual(P.startKbps("sharp"), 3000);
  assert.strictEqual(P.startKbps("nonsense"), 3000);
});

test("warningNotice explains a missing permission and keeps it on screen", () => {
  const shown = P.warningNotice(["input-permission"], [], true);
  assert.match(shown.text, /not allowed Accessibility/);
  assert.match(shown.text, /remove it with − and add it again/);
  assert.strictEqual(shown.ms, 0);
});

test("warningNotice announces a permission allowed during the session", () => {
  const shown = P.warningNotice([], ["input-permission"], true);
  assert.match(shown.text, /now allows Accessibility/);
  assert.ok(shown.ms > 0);
  // With control off, Accessibility is not needed, so there is nothing to announce.
  assert.strictEqual(P.warningNotice([], ["input-permission"], false), null);
  assert.strictEqual(P.warningNotice([], [], true), null);
});

test("warningNotice keeps the warnings still open after one is allowed, and ignores unknown names", () => {
  const shown = P.warningNotice(["screen-permission"], ["screen-permission", "input-permission"], true);
  assert.match(shown.text, /^The remote Mac now allows Accessibility/);
  assert.match(shown.text, /not allowed Screen Recording/);
  assert.strictEqual(shown.ms, 0);
  assert.strictEqual(P.warningNotice(["__proto__", "toString", 5], ["constructor"], true), null);
});

test("staleModifiers lets go of modifiers the system reports as up", () => {
  const held = new Map([["ShiftLeft", "ShiftLeft"], ["MetaLeft", "ControlLeft"], ["KeyA", "KeyA"], ["CapsLock", "CapsLock"]]);
  assert.deepStrictEqual(P.staleModifiers(held.keys(), { shift: false, ctrl: false, alt: false, meta: true }), ["ShiftLeft"]);
  assert.deepStrictEqual(P.staleModifiers(held.keys(), { shift: false, ctrl: false, alt: false, meta: false }), ["ShiftLeft", "MetaLeft"]);
  assert.deepStrictEqual(P.staleModifiers(held.keys(), { shift: true, ctrl: true, alt: true, meta: true }), []);
});

test("staleModifiers releases nothing without proof", () => {
  const held = ["ShiftLeft", "AltRight"];
  assert.deepStrictEqual(P.staleModifiers(held, undefined), []);
  assert.deepStrictEqual(P.staleModifiers(held, {}), []);
  assert.deepStrictEqual(P.staleModifiers(["CapsLock", "Fn", "toString"], { shift: false }), []);
});

test("staleButtons lets go of mouse buttons the system reports as up", () => {
  const held = new Set([0, 2]);
  assert.deepStrictEqual(P.staleButtons(held, 0), [0, 2]);
  assert.deepStrictEqual(P.staleButtons(held, 1), [2], "left still down");
  assert.deepStrictEqual(P.staleButtons(held, 2), [0], "right still down");
  assert.deepStrictEqual(P.staleButtons(held, 3), []);
  assert.deepStrictEqual(P.staleButtons(new Set([1]), 4), [], "middle is bit 4");
  assert.deepStrictEqual(P.staleButtons(new Set([1]), 1), [1]);
});

test("staleButtons releases nothing without a real button state", () => {
  const held = new Set([0]);
  for (const state of [undefined, null, "0", 1.5, -1, NaN]) assert.deepStrictEqual(P.staleButtons(held, state), []);
  assert.deepStrictEqual(P.staleButtons(new Set([7, "x"]), 0), [], "only buttons 0, 1 and 2 exist");
});

test("clickCount counts presses in a row by this computer's clock and position", () => {
  const first = { b: 0, at: 1000, x: 100, y: 100, n: 1 };
  assert.strictEqual(P.clickCount(null, { b: 0, at: 0, x: 0, y: 0 }), 1);
  assert.strictEqual(P.clickCount(first, { b: 0, at: 1300, x: 103, y: 98 }), 2, "quick and close: a double-click");
  assert.strictEqual(P.clickCount({ ...first, n: 2 }, { b: 0, at: 1200, x: 100, y: 100 }), 3, "triple-click");
  assert.strictEqual(P.clickCount(first, { b: 0, at: 1000 + P.CLICK.ms + 1, x: 100, y: 100 }), 1, "too slow");
  assert.strictEqual(P.clickCount(first, { b: 0, at: 1100, x: 100 + P.CLICK.px + 1, y: 100 }), 1, "moved away");
  assert.strictEqual(P.clickCount(first, { b: 2, at: 1100, x: 100, y: 100 }), 1, "another button");
  assert.strictEqual(P.clickCount(first, { b: 0, at: 900, x: 100, y: 100 }), 1, "clock went back");
  assert.strictEqual(P.clickCount({ ...first, n: P.CLICK.max }, { b: 0, at: 1100, x: 100, y: 100 }), P.CLICK.max, "capped");
});

test("connectionProblem names the step that did not work", () => {
  const stage = (state) => P.connectionProblem(state).stage;
  assert.strictEqual(stage({ online: false, answered: false, linked: false }), "no-server");
  assert.strictEqual(stage({ online: true, answered: false, linked: false }), "no-answer");
  assert.strictEqual(stage({ online: true, answered: true, linked: false }), "no-link");
  assert.strictEqual(stage({ online: true, answered: true, linked: true }), "no-reply");
});

test("connectionProblem suggests a relay only when none is set up", () => {
  const state = { online: true, answered: true, linked: false };
  assert.match(P.connectionProblem({ ...state, relay: false }).text, /VPN.*add a TURN relay/);
  const withRelay = P.connectionProblem({ ...state, relay: true }).text;
  assert.match(withRelay, /Check the relay.*VPN/);
  assert.doesNotMatch(withRelay, /add a TURN relay/);
});

test("candidateTypes lists the kinds of address and never the address", () => {
  const sdp = [
    "v=0",
    "a=candidate:1 1 udp 2122260223 192.168.1.5 50000 typ host generation 0",
    "a=candidate:2 1 udp 1686052607 203.0.113.9 50001 typ srflx raddr 192.168.1.5 rport 50000",
    "a=candidate:3 1 udp 2122260222 192.168.1.6 50002 typ host generation 0"
  ].join("\r\n");
  assert.deepStrictEqual(P.candidateTypes(sdp), ["host", "srflx"]);
  assert.deepStrictEqual(P.candidateTypes(undefined), []);
});
