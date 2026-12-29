"use strict";

const test = require("node:test");
const assert = require("node:assert");
const { PET, start, step } = require("../../src/main/pet-motion");

const AREA = { x: 0, y: 25, width: 1440, height: 875 };
const distance = (s, c) => Math.hypot(s.x - c.x, s.y - c.y);

function run(state, cursor, seconds, area = AREA, from = 0) {
  let now = from;
  for (let i = 0; i < seconds * 60; i += 1) {
    now += 1000 / 60;
    state = step(state, cursor, area, now, 1 / 60);
  }
  return state;
}

test("the pet walks to the cursor, stops beside it and sits", () => {
  const cursor = { x: 1200, y: 600 };
  let s = start({ x: 300, y: 300 }, AREA, 0);
  assert.equal(step(s, cursor, AREA, 16, 0.016).mode, "walk");
  s = run(s, cursor, 5);
  assert.equal(s.mode, "sit");
  assert.ok(distance(s, cursor) >= PET.crowd && distance(s, cursor) <= PET.far, `stops at ${distance(s, cursor)}`);
});

test("small cursor movements do not make it walk", () => {
  const s = start({ x: 500, y: 500 }, AREA, 0);
  assert.equal(step(s, { x: 520, y: 510 }, AREA, 16, 0.016).mode, "sit");
});

test("it steps aside when the cursor comes onto it, also at the edges and corners", () => {
  for (const cursor of [{ x: 700, y: 400 }, { x: 72, y: 400 }, { x: 1368, y: 400 }, { x: 2, y: 27 }, { x: 1438, y: 898 }]) {
    const near = { x: Math.min(1370, Math.max(70, cursor.x)), y: Math.min(830, Math.max(95, cursor.y)) };
    const s = run({ ...start(cursor, AREA, 0), ...near }, cursor, 3);
    assert.equal(s.mode, "sit", `settles for ${JSON.stringify(cursor)}`);
    assert.ok(distance(s, cursor) >= PET.crowd, `${distance(s, cursor)} from ${JSON.stringify(cursor)}`);
  }
});

test("it stays inside the display, whichever way that lies", () => {
  const left = { x: -1920, y: -200, width: 1920, height: 1080 };
  const s = run(start({ x: 500, y: 500 }, AREA, 0), { x: -1919, y: -199 }, 6, left);
  assert.ok(s.x >= left.x + PET.size / 2 && s.y >= left.y + PET.size / 2);
  assert.equal(s.mode, "sit");
});

test("it sleeps once the cursor has been still, and wakes when it moves", () => {
  const cursor = { x: 500, y: 500 };
  let s = start(cursor, AREA, 0);
  assert.equal(step(s, cursor, AREA, PET.sleepMs - 1, 0.05).mode, "sit");
  s = step(s, cursor, AREA, PET.sleepMs, 0.05);
  assert.equal(s.mode, "sleep");
  assert.equal(step(s, { x: 505, y: 500 }, AREA, PET.sleepMs + 50, 0.05).mode, "sit");
});
