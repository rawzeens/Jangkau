"use strict";

const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const config = require("../../src/main/config");

test("IDs are nine digits and format in groups of three", () => {
  for (let i = 0; i < 200; i += 1) assert.match(config.generateId(), /^[1-9]\d{8}$/);
  assert.equal(config.formatId("482193507"), "482 193 507");
  assert.equal(config.normalizeId("482 193 507"), "482193507");
  assert.equal(config.normalizeId("48219350"), null);
  assert.equal(config.peerIdFor("482193507"), "jangkau-482193507");
});

test("the store creates an ID once and keeps it", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jangkau-config-"));
  const first = config.createStore(dir).load();
  const second = config.createStore(dir).load();
  assert.equal(first.id, second.id);
  assert.equal(second.signaling.mode, "cloud");
  fs.rmSync(dir, { recursive: true, force: true });
});

test("recents keep the newest twenty without duplicates", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jangkau-config-"));
  const store = config.createStore(dir);
  store.load();
  for (let i = 0; i < 25; i += 1) store.addRecent({ id: String(100000000 + i), name: `pc${i}` });
  store.addRecent({ id: "100000003", name: "again" });
  const recents = store.get().recents;
  assert.equal(recents.length, 20);
  assert.equal(recents[0].id, "100000003");
  assert.equal(recents.filter((r) => r.id === "100000003").length, 1);
  fs.rmSync(dir, { recursive: true, force: true });
});
