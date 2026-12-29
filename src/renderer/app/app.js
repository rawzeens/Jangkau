"use strict";

const api = window.jangkau;
const $ = (selector) => document.querySelector(selector);
const REPO = "https://github.com/rawzeens/Jangkau";

let state = null;
let settingsDirty = false;
const THIS_LABEL = /Mac/.test(navigator.platform) ? "This Mac" : "This Computer";
$("#thisLabel").textContent = THIS_LABEL;
$("#paneTitle").textContent = THIS_LABEL;

// ---------- views ----------

document.querySelectorAll(".tab").forEach((tab) => {
  tab.addEventListener("click", () => {
    document.querySelectorAll(".tab").forEach((t) => t.removeAttribute("aria-current"));
    tab.setAttribute("aria-current", "page");
    $("#home").hidden = tab.dataset.view !== "home";
    $("#settings").hidden = tab.dataset.view !== "settings";
    $("#paneTitle").textContent = tab.dataset.view === "settings" ? "Settings" : THIS_LABEL;
    if (tab.dataset.view === "settings") fillSettings(true);
  });
});

function showError(el, text) {
  el.textContent = text || "";
  el.hidden = !text;
}

function timeAgo(at) {
  const minutes = Math.round((Date.now() - at) / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  return days < 30 ? `${days} d ago` : new Date(at).toLocaleDateString();
}

// ---------- render ----------

function render(next) {
  state = next;
  $("#myId").textContent = state.formattedId;
  $("#deviceTitle").textContent = state.deviceName;

  const statusText = {
    online: "Ready for connections",
    connecting: state.statusDetail || "Connecting to the server",
    offline: state.statusDetail || "Offline, retrying"
  };
  $("#statusDot").className = `dot ${state.status}`;
  $("#statusText").textContent = statusText[state.status] || state.status;

  $("#unattendedText").textContent = state.unattended ? "On" : "Off";
  $("#unattendedToggle").textContent = state.unattended ? "Turn Off" : "Set Password…";
  $("#unattendedNote").textContent = state.unattended
    ? "Anyone with this ID and the password can control this computer without asking."
    : "Every connection has to be accepted on this computer.";

  const perms = state.permissions;
  $("#permBlock").hidden = !perms.needed;
  if (perms.needed) {
    setPerm($("#permScreen"), $("#permScreenBtn"), perms.screen === "granted");
    setPerm($("#permAx"), $("#permAxBtn"), perms.accessibility === "granted");
  }

  const live = state.hostSession;
  $("#liveStrip").hidden = !live;
  if (live) {
    $("#liveText").textContent = `${live.viewerName} is ${live.control ? "controlling" : "viewing"} ${THIS_LABEL.replace("This", "this")}`;
    $("#liveText").title = live.formattedViewerId ? `From ID ${live.formattedViewerId}` : "";
    $("#liveStop").hidden = !live.control;
  }

  const update = state.update;
  $("#updateStrip").hidden = !(update && update.available);
  if (update && update.available) $("#updateText").textContent = `Jangkau ${update.version} is available.`;

  renderRecents();
  $("#version").textContent = state.version;
  if (!$("#settings").hidden) fillSettings(false);
}

function setPerm(label, button, granted) {
  label.textContent = granted ? "Allowed" : "Not Allowed";
  label.className = `perm-state ${granted ? "ok" : "no"}`;
  button.hidden = granted;
}

function renderRecents() {
  const list = $("#recentList");
  list.replaceChildren(
    ...state.recents.map((recent) => {
      const li = document.createElement("li");
      const go = document.createElement("button");
      go.className = "recent-go";
      const name = document.createElement("b");
      name.textContent = recent.name || "Remote computer";
      const id = document.createElement("span");
      id.className = "rid";
      id.textContent = recent.formattedId;
      const when = document.createElement("span");
      when.className = "when";
      when.textContent = timeAgo(recent.at);
      go.append(name, id, when);
      go.title = `Connect to ${recent.formattedId}`;
      go.addEventListener("click", () => {
        $("#remoteId").value = recent.formattedId;
        connect();
      });
      const remove = document.createElement("button");
      remove.className = "recent-x";
      remove.textContent = "×";
      remove.title = "Remove from list";
      remove.addEventListener("click", () => api.removeRecent(recent.id));
      li.append(go, remove);
      return li;
    })
  );
  $("#recentEmpty").hidden = state.recents.length > 0;
}

// ---------- this computer ----------

$("#copyId").addEventListener("click", async () => {
  await api.copyId();
  const button = $("#copyId");
  button.textContent = "Copied";
  setTimeout(() => (button.textContent = "Copy ID"), 1400);
});

$("#unattendedToggle").addEventListener("click", async () => {
  if (state.unattended) {
    await api.clearPassword();
    return;
  }
  $("#passwordForm").hidden = false;
  $("#pw1").focus();
});

$("#pwCancel").addEventListener("click", () => {
  $("#passwordForm").hidden = true;
  $("#passwordForm").reset();
  showError($("#pwError"), "");
});

$("#passwordForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const pw1 = $("#pw1").value;
  if (pw1 !== $("#pw2").value) return showError($("#pwError"), "The two passwords are not the same.");
  const result = await api.setPassword(pw1);
  if (!result.ok) return showError($("#pwError"), result.error);
  $("#passwordForm").reset();
  $("#passwordForm").hidden = true;
  showError($("#pwError"), "");
});

$("#permScreenBtn").addEventListener("click", () => api.requestPermission("screen"));
$("#permAxBtn").addEventListener("click", () => api.requestPermission("accessibility"));
$("#liveStop").addEventListener("click", () => api.stopHostControl());
$("#liveEnd").addEventListener("click", () => api.endHostSession());
$("#updateOpen").addEventListener("click", () => api.openUrl((state.update && state.update.url) || `${REPO}/releases/latest`));

// ---------- reach another computer ----------

const remoteId = $("#remoteId");
remoteId.addEventListener("input", () => {
  const digits = remoteId.value.replace(/\D/g, "").slice(0, 9);
  remoteId.value = digits.replace(/(\d{3})(?=\d)/g, "$1 ");
  showError($("#connectError"), "");
});

$("#pwReveal").addEventListener("click", () => {
  const row = $("#pwRow");
  row.hidden = !row.hidden;
  $("#pwReveal").textContent = row.hidden ? "Use Password" : "No Password";
  if (!row.hidden) $("#remotePw").focus();
  else $("#remotePw").value = "";
});

async function connect() {
  const digits = remoteId.value.replace(/\D/g, "");
  if (digits.length !== 9) {
    showError($("#connectError"), "An ID has 9 digits.");
    remoteId.focus();
    return;
  }
  const button = $("#connectBtn");
  button.disabled = true;
  const result = await api.connect(digits, $("#pwRow").hidden ? "" : $("#remotePw").value);
  button.disabled = false;
  if (!result || !result.ok) return showError($("#connectError"), (result && result.error) || "Could not start the connection.");
  $("#remotePw").value = "";
}

$("#connectForm").addEventListener("submit", (event) => {
  event.preventDefault();
  connect();
});

// ---------- settings ----------

function fillSettings(force) {
  if (!state || (settingsDirty && !force)) return;
  settingsDirty = false;
  if (document.activeElement !== $("#deviceName")) $("#deviceName").value = state.deviceNameSet ? state.deviceName : "";
  $("#deviceName").placeholder = state.deviceName;
  $("#openAtLogin").checked = state.openAtLogin;
  $("#openAtLogin").disabled = !state.canLaunchAtLogin;
  $("#loginNote").textContent = state.canLaunchAtLogin ? "" : state.platform === "linux" ? "Not available on Linux yet" : "Only in the installed app";
  $("#shareClipboard").checked = state.shareClipboard;
  $("#pet").checked = state.pet;
  $("#downloadsDir").textContent = state.downloadsDir;
  document.querySelectorAll('input[name="sigMode"]').forEach((radio) => {
    radio.checked = radio.value === state.signaling.mode;
  });
  $("#sigHost").value = state.signaling.host;
  $("#sigPort").value = state.signaling.port;
  $("#sigPath").value = state.signaling.path;
  $("#sigKey").value = state.signaling.key;
  $("#sigSecure").checked = state.signaling.secure;
  $("#turnUrls").value = state.turn.urls;
  $("#turnUser").value = state.turn.username;
  $("#turnCred").value = state.turn.credential;
  syncServerFields();
}

function syncServerFields() {
  const custom = document.querySelector('input[name="sigMode"]:checked');
  $("#customServer").classList.toggle("disabled", !custom || custom.value !== "custom");
}

document.querySelectorAll('input[name="sigMode"]').forEach((radio) => radio.addEventListener("change", syncServerFields));
["#sigHost", "#sigPort", "#sigPath", "#sigKey", "#sigSecure", "#turnUrls", "#turnUser", "#turnCred"].forEach((selector) => {
  $(selector).addEventListener("input", () => (settingsDirty = true));
});

async function save(patch, errorEl) {
  const result = await api.saveSettings(patch);
  showError(errorEl, result && result.ok ? "" : (result && result.error) || "Could not save.");
  return result && result.ok;
}

$("#deviceName").addEventListener("change", () => save({ deviceName: $("#deviceName").value }, $("#settingsError")));
$("#openAtLogin").addEventListener("change", () => save({ openAtLogin: $("#openAtLogin").checked }, $("#settingsError")));
$("#shareClipboard").addEventListener("change", () => save({ shareClipboard: $("#shareClipboard").checked }, $("#settingsError")));
$("#pet").addEventListener("change", () => save({ pet: $("#pet").checked }, $("#settingsError")));
$("#chooseFolder").addEventListener("click", async () => {
  const folder = await api.chooseFolder();
  if (folder) save({ downloadsDir: folder }, $("#settingsError"));
});
$("#openFolder").addEventListener("click", () => api.openFolder("downloads"));
$("#openLogs").addEventListener("click", () => api.openFolder("logs"));
$("#openRepo").addEventListener("click", () => api.openUrl(REPO));
$("#newId").addEventListener("click", async () => {
  const result = await api.newId();
  showError($("#settingsError"), result && result.ok ? "" : result && result.error);
});

$("#saveConnection").addEventListener("click", async () => {
  const mode = document.querySelector('input[name="sigMode"]:checked');
  const ok = await save(
    {
      signaling: {
        mode: mode ? mode.value : "cloud",
        host: $("#sigHost").value,
        port: Number($("#sigPort").value),
        path: $("#sigPath").value,
        key: $("#sigKey").value,
        secure: $("#sigSecure").checked
      },
      turn: { urls: $("#turnUrls").value, username: $("#turnUser").value, credential: $("#turnCred").value }
    },
    $("#settingsError")
  );
  if (ok) {
    settingsDirty = false;
    $("#savedNote").hidden = false;
    setTimeout(() => ($("#savedNote").hidden = true), 1800);
  }
});

$("#checkUpdates").addEventListener("click", async () => {
  const out = $("#updateResult");
  out.textContent = "Checking…";
  const result = await api.checkUpdates();
  if (!result || !result.ok) out.textContent = `Could not check: ${(result && result.error) || "no answer"}`;
  else if (result.update.available) out.textContent = `Version ${result.update.version} is available.`;
  else out.textContent = "You have the newest version.";
});

// ---------- start ----------

api.onState(render);
api.state().then(render);
setInterval(() => state && renderRecents(), 60000);
