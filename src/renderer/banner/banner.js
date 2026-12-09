"use strict";

const who = document.querySelector("#who");
const detail = document.querySelector("#detail");
const stop = document.querySelector("#stop");
let startedAt = Date.now();
let state = null;

function elapsed() {
  const seconds = Math.floor((Date.now() - startedAt) / 1000);
  const m = Math.floor(seconds / 60);
  const s = String(seconds % 60).padStart(2, "0");
  return m >= 60 ? `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m` : `${m}:${s}`;
}

function render() {
  if (!state) return;
  who.textContent = `${state.viewerName} is ${state.control ? "controlling" : "viewing"} this computer`;
  const parts = [];
  if (state.formattedViewerId) parts.push(`ID ${state.formattedViewerId}`);
  parts.push(state.via === "password" ? "unattended password" : "accepted here");
  parts.push(elapsed());
  detail.textContent = parts.join(" · ");
  stop.hidden = !state.control;
}

stop.addEventListener("click", () => window.banner.stopControl());
document.querySelector("#end").addEventListener("click", () => window.banner.end());
window.banner.onUpdate((next) => {
  if (!next) return;
  state = next;
  startedAt = next.startedAt || startedAt;
  render();
});
window.banner.get().then((initial) => {
  if (!initial) return;
  state = initial;
  startedAt = initial.startedAt || startedAt;
  render();
});
setInterval(render, 1000);
