"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const os = require("os");

const PEER_PREFIX = "jangkau-";
const ID_PATTERN = /^\d{9}$/;

const DEFAULTS = Object.freeze({
  schema: 1,
  id: "",
  deviceName: "",
  openAtLogin: false,
  shareClipboard: true,
  pet: false,
  cmdAsCtrl: true,
  quality: "balanced",
  downloadsDir: "",
  unattended: null,
  signaling: { mode: "cloud", host: "", port: 443, path: "/", key: "peerjs", secure: true },
  turn: { urls: "", username: "", credential: "" },
  recents: [],
  trayHintShown: false
});

function generateId() {
  return String(crypto.randomInt(100000000, 1000000000));
}

function formatId(id) {
  const digits = String(id || "").replace(/\D/g, "");
  return digits.replace(/(\d{3})(?=\d)/g, "$1 ").trim();
}

function normalizeId(value) {
  const digits = String(value || "").replace(/\D/g, "");
  return ID_PATTERN.test(digits) ? digits : null;
}

function peerIdFor(id) {
  return `${PEER_PREFIX}${id}`;
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function merge(saved) {
  const next = { ...clone(DEFAULTS), ...saved };
  next.signaling = { ...DEFAULTS.signaling, ...(saved && saved.signaling) };
  next.turn = { ...DEFAULTS.turn, ...(saved && saved.turn) };
  next.recents = Array.isArray(next.recents) ? next.recents.filter((r) => r && ID_PATTERN.test(r.id)).slice(0, 20) : [];
  if (!ID_PATTERN.test(next.id)) next.id = generateId();
  return next;
}

function createStore(dir) {
  const file = path.join(dir, "config.json");
  let data = null;

  function load() {
    let saved = {};
    try {
      saved = JSON.parse(fs.readFileSync(file, "utf8"));
    } catch {}
    data = merge(saved);
    if (data.id !== saved.id) save();
    return data;
  }

  function save() {
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, file);
  }

  function get() {
    return data || load();
  }

  function update(patch) {
    data = merge({ ...get(), ...patch });
    save();
    return data;
  }

  function addRecent(entry) {
    const recents = get().recents.filter((r) => r.id !== entry.id);
    recents.unshift({ id: entry.id, name: String(entry.name || "").slice(0, 64), at: Date.now() });
    return update({ recents: recents.slice(0, 20) });
  }

  function removeRecent(id) {
    return update({ recents: get().recents.filter((r) => r.id !== id) });
  }

  return { file, load, get, update, addRecent, removeRecent };
}

// The name other computers see: the one set in Settings, else the Mac or PC name.
function deviceName(c) {
  return (c && c.deviceName) || os.hostname().replace(/\.local$/i, "");
}

module.exports = {
  DEFAULTS,
  ID_PATTERN,
  PEER_PREFIX,
  createStore,
  deviceName,
  formatId,
  generateId,
  merge,
  normalizeId,
  peerIdFor
};
