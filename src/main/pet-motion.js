"use strict";

// Where the desktop pet goes, without any window or timer, so it can be tested.
// Positions are the pet's centre in screen points; `area` is the usable part of
// the display the cursor is on.

const PET = Object.freeze({
  size: 140,
  // Starts walking when the cursor is farther than `far`, stops at `near`, and steps
  // aside when the cursor comes closer than `crowd`, so it never covers what is under it.
  far: 150,
  near: 95,
  crowd: 60,
  maxSpeed: 900,
  sleepMs: 30000
});

function clampTo(area, point) {
  const half = PET.size / 2;
  const clamp = (v, min, max) => Math.max(min, Math.min(Math.max(min, max), v));
  return {
    x: clamp(point.x, area.x + half, area.x + area.width - half),
    y: clamp(point.y, area.y + half, area.y + area.height - half)
  };
}

function start(cursor, area, now) {
  const at = clampTo(area, { x: cursor.x - PET.near, y: cursor.y });
  return { x: at.x, y: at.y, mode: "sit", aside: 0, dx: 0, dy: 1, speed: 0, cursor: { x: cursor.x, y: cursor.y }, movedAt: now };
}

// One step of `dt` seconds. Returns a new state; mode is "walk", "sit" or "sleep".
function step(state, cursor, area, now, dt) {
  const s = { ...state, cursor: { x: cursor.x, y: cursor.y } };
  if (cursor.x !== state.cursor.x || cursor.y !== state.cursor.y) s.movedAt = now;

  const distance = Math.hypot(cursor.x - s.x, cursor.y - s.y);
  if (!s.aside && distance < PET.crowd) {
    // Away from the cursor, unless the edge of the screen is there.
    const side = s.x >= cursor.x ? 1 : -1;
    const there = clampTo(area, { x: cursor.x + side * PET.near, y: s.y });
    s.aside = Math.abs(there.x - cursor.x) >= PET.crowd ? side : -side;
  } else if (s.aside && distance >= PET.near - 5) {
    s.aside = 0;
  }

  let goal = null;
  if (s.aside) goal = { x: cursor.x + s.aside * PET.near, y: s.y };
  else if (distance > (state.mode === "walk" ? PET.near + 4 : PET.far)) {
    const k = PET.near / distance;
    goal = { x: cursor.x + (s.x - cursor.x) * k, y: cursor.y + (s.y - cursor.y) * k };
  }
  if (goal) goal = clampTo(area, goal);

  const left = goal ? Math.hypot(goal.x - s.x, goal.y - s.y) : 0;
  if (left > 1) {
    s.speed = Math.min(PET.maxSpeed, 70 + left * 3);
    const move = Math.min(left, s.speed * dt);
    s.dx = (goal.x - s.x) / left;
    s.dy = (goal.y - s.y) / left;
    s.x += s.dx * move;
    s.y += s.dy * move;
    s.mode = "walk";
    return s;
  }
  s.aside = 0;
  s.speed = 0;
  s.mode = now - s.movedAt >= PET.sleepMs ? "sleep" : "sit";
  return s;
}

module.exports = { PET, clampTo, start, step };
