"use strict";

const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const clip = require("../../src/main/clip");

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test("a Mac file list keeps every character of a path", () => {
  const paths = ["/tmp/a b.txt", "/tmp/R&D <draft>.pdf", "/tmp/&amp;.txt"];
  assert.deepEqual(clip.parsePlistPaths(clip.plistPaths(paths)), paths);
});

test("a URI list gives local files only", () => {
  const file = path.join(os.tmpdir(), "a b.txt");
  const url = require("url").pathToFileURL(file).href;
  assert.deepEqual(clip.parseUriList(`https://example.com/x\r\n${url}\r\n`), [file]);
});

test("folders and missing files are not sent", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jangkau-clip-"));
  const file = path.join(dir, "one.txt");
  fs.writeFileSync(file, "hi");
  assert.deepEqual(clip.sendableFiles([dir, file, path.join(dir, "gone")]), [{ path: file, size: 2 }]);
});

test("the watch reports what is newly copied, and never what it wrote itself", async () => {
  const board = clip.memoryClipboard();
  await board.write({ kind: "text", text: "already there" });
  const seen = [];
  const watch = clip.watchClipboard(board, (content) => seen.push(content.text), { interval: 5 });
  await sleep(30);
  await watch.write({ kind: "text", text: "from the other side" });
  await sleep(30);
  await board.write({ kind: "text", text: "copied here" });
  await sleep(30);
  watch.stop();
  assert.deepEqual(seen, ["copied here"]);
});
