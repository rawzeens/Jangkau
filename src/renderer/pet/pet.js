"use strict";

// Draws the cat. Every part is a sphere or a cone, stretched and placed by a matrix;
// a pose is a set of numbers between 0 and 1 (walking, sitting, asleep) that the
// parts are blended by, so one pose flows into the next.
// The cat faces +z, y is up, and its feet are at y = 0.

const canvas = document.querySelector("#cat");
const gl = canvas.getContext("webgl", { alpha: true, antialias: true, premultipliedAlpha: true });

const VERTEX = `
attribute vec3 pos;
attribute vec3 normal;
uniform mat4 view;
uniform mat4 model;
uniform mat3 turn;
varying vec3 vNormal;
varying vec3 vPos;
void main() {
  vNormal = turn * normal;
  vPos = pos;
  gl_Position = view * model * vec4(pos, 1.0);
}`;
const FRAGMENT = `
precision mediump float;
uniform vec4 color;
uniform float stripes;
uniform float flat_;
varying vec3 vNormal;
varying vec3 vPos;
void main() {
  if (flat_ > 0.5) {
    float a = color.a * smoothstep(1.0, 0.2, length(vPos.xz));
    gl_FragColor = vec4(color.rgb * a, a);
    return;
  }
  vec3 n = normalize(vNormal);
  float sun = 0.5 + 0.5 * dot(n, normalize(vec3(-0.45, 0.8, 0.55)));
  vec3 base = color.rgb;
  float band = smoothstep(0.35, 0.6, sin(vPos.z * 11.0)) * smoothstep(0.1, 0.45, vPos.y) * stripes;
  base = mix(base, base * vec3(0.78, 0.6, 0.5), band);
  vec3 lit = base * mix(vec3(0.6, 0.55, 0.66), vec3(1.08, 1.05, 1.0), smoothstep(0.1, 0.85, sun));
  lit += 0.10 * pow(1.0 - max(n.z, 0.0), 3.0);
  gl_FragColor = vec4(min(lit, 1.0), 1.0);
}`;

const FUR = [0.96, 0.62, 0.3, 1];
const STRIPE = [0.78, 0.4, 0.17, 1];
const CREAM = [1, 0.93, 0.83, 1];
const PINK = [0.95, 0.58, 0.58, 1];
const DARK = [0.13, 0.1, 0.12, 1];
const WHITE = [1, 1, 1, 1];

// ---------- matrices (column-major) ----------

const multiply = (a, b) => {
  const out = new Array(16);
  for (let c = 0; c < 4; c += 1) {
    for (let r = 0; r < 4; r += 1) {
      out[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    }
  }
  return out;
};
const move = (x, y, z) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
const scale = (x, y, z) => [x, 0, 0, 0, 0, y, 0, 0, 0, 0, z, 0, 0, 0, 0, 1];
const rotX = (a) => [1, 0, 0, 0, 0, Math.cos(a), Math.sin(a), 0, 0, -Math.sin(a), Math.cos(a), 0, 0, 0, 0, 1];
const rotY = (a) => [Math.cos(a), 0, -Math.sin(a), 0, 0, 1, 0, 0, Math.sin(a), 0, Math.cos(a), 0, 0, 0, 0, 1];
const rotZ = (a) => [Math.cos(a), Math.sin(a), 0, 0, -Math.sin(a), Math.cos(a), 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const chain = (...list) => list.reduce(multiply);
const mix = (a, b, t) => a + (b - a) * t;

function perspective(fov, near, far) {
  const f = 1 / Math.tan(fov / 2);
  return [f, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, (2 * far * near) / (near - far), 0];
}

// Normals under a stretched part: the inverse transpose of its upper 3×3.
function normalMatrix(m) {
  const [a, b, c, , d, e, f, , g, h, i] = m;
  const A = e * i - f * h;
  const B = f * g - d * i;
  const C = d * h - e * g;
  const det = a * A + b * B + c * C || 1;
  return [A, B, C, c * h - b * i, a * i - c * g, b * g - a * h, b * f - c * e, c * d - a * f, a * e - b * d].map((v) => v / det);
}

// ---------- shapes ----------

function sphere(rows = 18, cols = 28) {
  const points = [];
  const at = (r, c) => {
    const v = (r / rows) * Math.PI;
    const u = (c / cols) * Math.PI * 2;
    return [Math.sin(v) * Math.cos(u), Math.cos(v), Math.sin(v) * Math.sin(u)];
  };
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      for (const p of [at(r, c), at(r + 1, c), at(r, c + 1), at(r, c + 1), at(r + 1, c), at(r + 1, c + 1)]) points.push(...p, ...p);
    }
  }
  return points;
}

function cone(cols = 24) {
  const points = [];
  const rim = (c) => [Math.cos((c / cols) * Math.PI * 2), 0, Math.sin((c / cols) * Math.PI * 2)];
  for (let c = 0; c < cols; c += 1) {
    const a = rim(c);
    const b = rim(c + 1);
    points.push(...a, a[0], 0.5, a[2], 0, 1, 0, a[0] + b[0], 1, a[2] + b[2], ...b, b[0], 0.5, b[2]);
  }
  return points;
}

function disc(cols = 32) {
  const points = [];
  const rim = (c) => [Math.cos((c / cols) * Math.PI * 2), 0, Math.sin((c / cols) * Math.PI * 2)];
  for (let c = 0; c < cols; c += 1) for (const p of [[0, 0, 0], rim(c), rim(c + 1)]) points.push(...p, 0, 1, 0);
  return points;
}

let uniforms = null;
let shapes = null;

function setup() {
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.bindAttribLocation(program, 0, "pos");
  gl.bindAttribLocation(program, 1, "normal");
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(`cat shader: ${gl.getProgramInfoLog(program)}`);
  gl.useProgram(program);
  uniforms = Object.fromEntries(["view", "model", "turn", "color", "stripes", "flat_"].map((name) => [name, gl.getUniformLocation(program, name)]));
  shapes = Object.fromEntries(
    Object.entries({ sphere: sphere(), cone: cone(), disc: disc() }).map(([name, points]) => {
      const buffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(points), gl.STATIC_DRAW);
      return [name, { buffer, count: points.length / 6 }];
    })
  );
  gl.enableVertexAttribArray(0);
  gl.enableVertexAttribArray(1);
  gl.enable(gl.DEPTH_TEST);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
}

function draw(name, model, color, { stripes = 0, flat = 0 } = {}) {
  const shape = shapes[name];
  gl.bindBuffer(gl.ARRAY_BUFFER, shape.buffer);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0);
  gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 12);
  gl.uniformMatrix4fv(uniforms.model, false, model);
  gl.uniformMatrix3fv(uniforms.turn, false, normalMatrix(model));
  gl.uniform4fv(uniforms.color, color);
  gl.uniform1f(uniforms.stripes, stripes);
  gl.uniform1f(uniforms.flat_, flat);
  gl.drawArrays(gl.TRIANGLES, 0, shape.count);
}

// ---------- the cat ----------

let target = { mode: "sit", mood: "", dx: 0, dy: 1, speed: 0, lookX: 0, lookY: 0 };
const pose = { sit: 1, sleep: 0, happy: 0, sad: 0, looking: 0, yaw: 0, headYaw: 0, headPitch: 0, stride: 0 };

const turnTo = (from, to) => Math.atan2(Math.sin(to - from), Math.cos(to - from));

function advance(dt, time) {
  const ease = (key, to, rate) => (pose[key] += (to - pose[key]) * (1 - Math.exp(-rate * dt)));
  const walking = target.mode === "walk";
  const asleep = target.mode === "sleep" && !target.mood;
  ease("sit", walking || asleep ? 0 : 1, 9);
  ease("sleep", asleep ? 1 : 0, 4);
  for (const mood of ["happy", "sad", "looking"]) ease(mood, target.mood === mood ? 1 : 0, 6);

  // Down the screen is towards the person, so walking down shows the cat's face.
  const side = Math.max(-1, Math.min(1, target.lookX / 200));
  const facing = walking ? Math.atan2(target.dx, target.dy) : asleep ? 0.9 : side * 0.6;
  pose.yaw += turnTo(pose.yaw, facing) * (1 - Math.exp(-10 * dt));
  const search = pose.looking * Math.sin(time * 2.2) * 0.7;
  ease("headYaw", walking || asleep ? 0 : side * 0.5 * (1 - pose.looking) + search, 8);
  ease("headPitch", walking || asleep ? 0 : Math.max(-0.35, Math.min(0.3, target.lookY / 400)), 8);
  if (walking) pose.stride += dt * (6 + Math.min(target.speed, 700) / 45);
}

function drawCat(time) {
  const { sit, sleep } = pose;
  const walk = Math.max(0, 1 - sit - sleep);
  const breath = Math.sin(time * (sleep > 0.5 ? 1.6 : 2.6)) * 0.012;
  const bounce = Math.abs(Math.sin(pose.stride)) * 0.05 * walk + Math.abs(Math.sin(time * 7)) * 0.13 * pose.happy * sit;
  const root = chain(rotY(pose.yaw), move(0, bounce, -0.05));

  draw("disc", chain(rotY(pose.yaw), move(0, 0.005, 0), scale(0.55, 1, 0.75)), [0.05, 0.03, 0.08, 0.3], { flat: 1 });
  gl.clear(gl.DEPTH_BUFFER_BIT);

  // Body: level when walking, raised at the chest when sitting, low when asleep.
  const bodyY = 0.56 * walk + 0.5 * sit + 0.27 * sleep;
  const body = chain(root, move(0, bodyY, 0), rotX(-0.85 * sit));
  draw("sphere", chain(body, scale(0.29 + 0.07 * sleep + breath, 0.29 - 0.03 * sleep + breath, 0.5)), FUR, { stripes: 1 });
  draw("sphere", chain(body, move(0, -0.06 - 0.02 * sit, 0.24), scale(0.215, 0.215, 0.27)), CREAM);

  // Legs swing from the hip in diagonal pairs; asleep they are tucked under.
  for (const x of [-1, 1]) {
    const swing = Math.sin(pose.stride + (x > 0 ? 0 : Math.PI)) * 0.6 * walk;
    const front = chain(root, move(x * 0.16, mix(0.44, 0.2, sleep), mix(0.3, 0.24, sit) + 0.06 * sleep), rotX(swing + 1.2 * sleep));
    draw("sphere", chain(front, move(0, -0.18, 0), scale(0.085, 0.25, 0.09)), FUR);
    draw("sphere", chain(front, move(0, -0.38, 0.03), scale(0.095, 0.065, 0.12)), CREAM);
    const back = chain(root, move(x * mix(0.17, 0.23, sit), mix(mix(0.44, 0.27, sit), 0.2, sleep), -0.28), rotX(-swing - 1.25 * sit - 1.2 * sleep));
    draw("sphere", chain(back, move(0, -0.05, 0), scale(0.11 + 0.03 * sit, 0.19, 0.16)), FUR);
    draw("sphere", chain(back, move(0, -0.18, 0), scale(0.08, 0.23 * mix(1, 0.7, sit), 0.085)), FUR);
    const foot = chain(root, move(x * mix(0.17, 0.25, sit), 0.06, mix(-0.28, 0.1, sit)));
    if (sit > 0.5) draw("sphere", chain(foot, scale(0.09, 0.06, 0.14)), CREAM);
    else draw("sphere", chain(back, move(0, -0.38, 0.03), scale(0.09, 0.065, 0.12)), CREAM);
  }

  // Tail: a chain of balls, each bent a little from the one before.
  let tail = chain(root, move(0, mix(mix(0.66, 0.16, sit), 0.2, sleep), mix(-0.44, -0.4, sit)), rotX(mix(mix(-0.7, -1.35, sit), -1.5, sleep)));
  for (let i = 0; i < 16; i += 1) {
    const sway = Math.sin(time * (2 + 5 * pose.happy) - i * 0.3) * (0.07 + 0.035 * pose.happy) * (1 - sleep);
    tail = chain(tail, rotZ(sway + 0.18 * sleep + 0.07 * sit), rotX(0.07 * walk + 0.08 * sit), move(0, 0.052, 0));
    draw("sphere", chain(tail, scale(0.068, 0.07, 0.068)), i > 12 ? CREAM : FUR);
  }

  // Head.
  const headY = 0.93 * walk + 1.02 * sit + 0.36 * sleep;
  const headZ = 0.47 * walk + 0.27 * sit + 0.5 * sleep;
  const head = chain(
    root,
    move(0, headY - 0.08 * pose.sad, headZ),
    rotY(pose.headYaw),
    rotX(pose.headPitch + 0.32 * pose.sad + 0.15 * sleep),
    rotZ(0.14 * sleep + 0.12 * pose.looking * Math.sin(time * 1.1))
  );
  draw("sphere", chain(head, scale(0.36, 0.32, 0.32)), FUR);
  for (const x of [-1, 1]) {
    // Ears drop to the side when sad.
    const ear = chain(head, move(x * 0.2, 0.2 - 0.03 * pose.sad, 0), rotZ(-x * (0.28 + 0.75 * pose.sad)));
    draw("cone", chain(ear, scale(0.125, 0.27, 0.085)), FUR);
    draw("cone", chain(ear, move(0, 0.02, 0.035), scale(0.075, 0.18, 0.06)), PINK);
    draw("sphere", chain(head, move(x * 0.075, -0.115, 0.27), scale(0.1, 0.08, 0.075)), CREAM);
    draw("sphere", chain(head, move(x * 0.235, -0.09, 0.225), scale(0.055, 0.035, 0.03)), PINK);
    // Eyes: open, blinking, or closed when asleep or happy.
    const blink = time % 4.3 < 0.13 ? 1 : 0;
    const closed = Math.max(blink, sleep, pose.happy);
    const height = mix(0.075, 0.014, closed) * (1 + 0.2 * pose.looking);
    draw("sphere", chain(head, move(x * 0.145, 0.025, 0.278), rotZ(x * 0.35 * pose.sad), scale(0.056, height, 0.035)), DARK);
    if (closed < 0.5) draw("sphere", chain(head, move(x * 0.145 - 0.016, 0.052, 0.31), scale(0.018, 0.02, 0.01)), WHITE);
  }
  for (const x of [-1, 0, 1]) {
    draw("sphere", chain(head, rotX(-0.95), rotY(x * 0.27), move(0, 0, 0.312), scale(0.024, 0.085, 0.02)), STRIPE);
  }
  draw("sphere", chain(head, move(0, -0.07, 0.34), scale(0.034, 0.024, 0.02)), PINK);
}

// ---------- frames ----------

let last = 0;
let drawnAt = 0;

function frame(ms) {
  requestAnimationFrame(frame);
  // Fewer frames when there is little to see.
  const gap = target.mode === "walk" || target.mood ? 14 : target.mode === "sit" ? 30 : 90;
  if (ms - drawnAt < gap || gl.isContextLost()) return;
  drawnAt = ms;
  const dt = Math.min(0.1, (ms - last) / 1000);
  last = ms;
  const size = Math.round(canvas.clientWidth * window.devicePixelRatio);
  if (canvas.width !== size || canvas.height !== size) canvas.width = canvas.height = size;
  gl.viewport(0, 0, size, size);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  gl.uniformMatrix4fv(uniforms.view, false, chain(perspective(0.5, 1, 20), move(0, -0.08, -5), rotX(0.38), move(0, -0.55, 0)));
  advance(dt, ms / 1000);
  drawCat(ms / 1000);
}

window.pet.onState((state) => (target = state));
if (gl) {
  setup();
  canvas.addEventListener("webglcontextlost", (event) => event.preventDefault());
  canvas.addEventListener("webglcontextrestored", setup);
  requestAnimationFrame(frame);
}
