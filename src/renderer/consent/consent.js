"use strict";

const PLATFORM = { darwin: "Mac", win32: "Windows PC", linux: "Linux computer" };
let deciding = false;
document.querySelector("#here").textContent = /Mac/.test(navigator.platform) ? "this Mac" : "this computer";

function decide(choice) {
  if (deciding) return;
  deciding = true;
  document.querySelectorAll("button").forEach((button) => (button.disabled = true));
  window.consent.decide(choice);
}

document.querySelector("#control").addEventListener("click", () => decide("control"));
document.querySelector("#view").addEventListener("click", () => decide("view"));
document.querySelector("#deny").addEventListener("click", () => decide("deny"));
window.addEventListener("keydown", (event) => {
  if (event.key === "Escape") decide("deny");
});

window.consent.get().then((payload) => {
  if (!payload) return;
  document.querySelector("#name").textContent = payload.name;
  // "From a Mac with ID 761 909 233.": the ID is what the person here should check.
  const meta = document.querySelector("#meta");
  const from = PLATFORM[payload.platform] ? `From a ${PLATFORM[payload.platform]}` : "From";
  if (payload.formattedId) {
    const id = document.createElement("b");
    id.textContent = payload.formattedId;
    meta.replaceChildren(`${from} with ID `, id, ". Only allow someone you know.");
  } else {
    meta.textContent = `${PLATFORM[payload.platform] ? `${from}, no` : "No"} Jangkau ID given. Only allow someone you know.`;
  }
  const deadline = Date.now() + payload.timeoutMs;
  const timer = document.querySelector("#timer");
  const tick = () => {
    const left = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
    timer.textContent = `Declines in ${left} seconds`;
    if (left === 0) decide("timeout");
  };
  tick();
  setInterval(tick, 500);
  document.querySelector("#deny").focus();
});
