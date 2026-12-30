"use strict";

// End-to-end test: one Jangkau instance reaches itself through a local PeerJS
// server. Screen capture and input injection are replaced by fakes, so the test
// needs no OS permissions and never touches the real mouse, keyboard or clipboard.
//   node test/e2e/run.js            all scenarios
//   node test/e2e/run.js password   one scenario

const fs = require("fs");
const os = require("os");
const net = require("net");
const path = require("path");
const assert = require("assert");
const { spawn } = require("child_process");
const { PeerServer } = require("peer");
const electron = require("electron");

const ROOT = path.join(__dirname, "..", "..");
const HOST_ID = "123456789";

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
    server.on("error", reject);
  });
}

function runApp(port, env, workDir, settings) {
  const userData = path.join(workDir, "user");
  const downloads = path.join(workDir, "downloads");
  fs.mkdirSync(userData, { recursive: true });
  fs.writeFileSync(
    path.join(userData, "config.json"),
    JSON.stringify({
      id: HOST_ID,
      deviceName: "E2E test host",
      shareClipboard: false,
      downloadsDir: downloads,
      ...settings,
      signaling: { mode: "custom", host: "127.0.0.1", port, path: "/jangkau", key: "peerjs", secure: false }
    })
  );
  const report = path.join(workDir, "report.json");
  const inputLog = path.join(workDir, "input.log");
  const shots = path.join(workDir, "shots");
  return new Promise((resolve) => {
    const child = spawn(electron, [ROOT], {
      env: {
        ...process.env,
        JANGKAU_TEST: "1",
        JANGKAU_TEST_HIDDEN: process.env.JANGKAU_SHOW ? "0" : "1",
        JANGKAU_USER_DATA: userData,
        JANGKAU_FAKE_CAPTURE: "1",
        JANGKAU_FAKE_INPUT: inputLog,
        JANGKAU_AUTO_CONNECT: HOST_ID,
        JANGKAU_TEST_REPORT: report,
        JANGKAU_SCREENSHOTS: shots,
        JANGKAU_TEST_TIMEOUT_MS: "45000",
        ...env
      },
      stdio: ["ignore", "pipe", "pipe"]
    });
    let output = "";
    child.stdout.on("data", (d) => (output += d));
    child.stderr.on("data", (d) => (output += d));
    child.on("exit", () => {
      const result = fs.existsSync(report) ? JSON.parse(fs.readFileSync(report, "utf8")) : null;
      // "R" (let go of everything) is sent on every session change and injects nothing.
      const input = fs.existsSync(inputLog) ? fs.readFileSync(inputLog, "utf8").trim().split("\n").filter((l) => l && l !== "R") : [];
      const received = fs.existsSync(downloads) ? fs.readdirSync(downloads) : [];
      resolve({ result, input, received, downloads, shots, output });
    });
  });
}

function expectedFileBytes() {
  const bytes = Buffer.alloc(200 * 1024);
  for (let i = 0; i < bytes.length; i += 1) bytes[i] = (i * 31 + 7) % 251;
  return bytes;
}

const SCENARIOS = {
  consent: {
    env: { JANGKAU_AUTO_ACCEPT: "control" },
    settings: { pet: true },
    check(run) {
      const r = run.result;
      assert.ok(r && r.ok, "session completed");
      assert.equal(r.pet.visible, false, "the pet is away while this computer is viewed");
      assert.equal(r.host.via, "consent");
      assert.equal(r.accepted.control, true);
      assert.ok(r.statsBefore.frames >= 10, "video frames decoded");
      assert.ok(r.video.width > 0 && r.video.height > 0, "video has a size");
      assert.ok(run.input.some((l) => l.startsWith("M ")), "pointer moved");
      assert.ok(run.input.includes("D 0 320 540") || run.input.some((l) => l.startsWith("D 0 ")), "button pressed");
      assert.ok(run.input.some((l) => l.startsWith("U 0 ")), "button released");
      assert.ok(run.input.some((l) => l.startsWith("W ")), "wheel");
      // Keys pressed through the real window reach the other side together with their key-ups.
      assert.deepEqual(r.keysStillHeld, [], "no key left held in the viewer");
      let bDown = -1;
      if (process.platform === "linux") {
        // No key map for Linux yet: the viewer sends keys, and none may be pressed here.
        assert.deepEqual(run.input.filter((l) => l.startsWith("K ")), [], "no keys on Linux");
      } else {
        assert.ok(run.input.filter((l) => l.startsWith("K ")).length >= 4, "keys");
        const enter = process.platform === "darwin" ? "36" : "13";
        const enterDown = run.input.findIndex((l) => l.startsWith(`K ${enter} 1`));
        const enterUp = run.input.findIndex((l) => l.startsWith(`K ${enter} 0`));
        const firstMove = run.input.findIndex((l) => l.startsWith("M "));
        assert.ok(enterDown >= 0 && enterUp > enterDown, "Enter pressed and released");
        assert.ok(enterUp < firstMove, "Enter released right away, not by the stuck-key timer");
        // Shift's key-up was lost; the next key, typed without Shift, lets go of it first.
        const [shift, keyB] = process.platform === "darwin" ? ["56", "11"] : ["160", "66"];
        const shiftDown = run.input.findIndex((l) => l.startsWith(`K ${shift} 1`));
        const shiftUp = run.input.findIndex((l) => l.startsWith(`K ${shift} 0`));
        bDown = run.input.findIndex((l) => l.startsWith(`K ${keyB} 1`));
        assert.ok(shiftDown >= 0 && shiftUp > shiftDown, "Shift pressed and released");
        assert.ok(bDown > shiftUp && bDown < firstMove, "Shift released before B, without waiting for anything else");
      }
      // The real mouse went down in the picture and its release was lost; the next move,
      // made with no button down, lets go of it before moving anything over there.
      assert.deepEqual(r.buttonsStillHeld, [], "no mouse button left held in the viewer");
      const mouseDown = run.input.findIndex((l) => l.startsWith("D 0 "));
      const mouseUp = run.input.findIndex((l, i) => i > mouseDown && l.startsWith("U 0 "));
      const dragged = run.input.slice(mouseDown + 1, mouseUp).filter((l) => l.startsWith("M "));
      assert.ok(mouseDown > bDown && mouseUp > mouseDown, `mouse pressed and released (${JSON.stringify(run.input.slice(mouseDown, mouseDown + 6))})`);
      assert.ok(dragged.length <= 1, `only the drag moved with the button down, then the lost release was sent (${JSON.stringify(run.input.slice(mouseDown, mouseUp + 2))})`);
      assert.ok(run.input[mouseUp + 1] && run.input[mouseUp + 1].startsWith("M "), "the move after the release went through as a plain move");
      // Clicks are counted in the viewer: the lost-release press, then a double-click and,
      // after a pause, a single click again. The host passes each count to the helper.
      const counts = run.input.filter((l) => /^D 0 \S+ \S+ \d$/.test(l)).map((l) => l.split(" ")[4]);
      assert.deepEqual(counts, ["1", "1", "2", "1"], `click counts from the viewer (${JSON.stringify(run.input.filter((l) => l.startsWith("D ") || l.startsWith("U ")))})`);
      // The control check runs over the input channel and gets answered.
      assert.ok(r.hostFeatures.includes("pong") && r.hostFeatures.includes("clicks"), "host lists its features");
      assert.ok(Number.isFinite(r.inputMs) && r.inputMs >= 0, `input delay measured (${r.inputMs})`);
      // No answer for too long: input counts as stuck, the person is told, moves wait.
      const st = r.stall;
      assert.ok(st && st.stalled && /not reaching/.test(st.notice), `stuck input is shown (${JSON.stringify(st)})`);
      assert.ok(st.moveHeld && st.recovered && st.moveSent, `moves wait while stuck and go out after (${JSON.stringify(st)})`);
      assert.deepEqual(run.received, ["jangkau-test.bin"]);
      assert.ok(fs.readFileSync(path.join(run.downloads, "jangkau-test.bin")).equals(expectedFileBytes()), "file arrived intact");
      assert.equal(r.quality, "low");
      // Full screen hides the toolbar and status line; the picture must take their place.
      const fs1 = r.fullScreen;
      assert.deepEqual(fs1.stage, fs1.window, `full-screen picture fills the window (${JSON.stringify(fs1)})`);
      assert.deepEqual(fs1.video, fs1.window, "full-screen video fills the window");
      assert.deepEqual(fs1.peekStage, fs1.window, "the toolbar peeks in over the picture without shrinking it");
      assert.ok(fs1.peekBar[1] > 0, "the toolbar shows when the pointer touches the top");
      // The host reports its encoder; on a Mac the video goes H.264 through VideoToolbox.
      assert.ok(r.hostStats && r.hostStats.codec, "host reports encoder stats");
      if (process.platform === "darwin") assert.match(r.hostStats.codec, /H264/i, "H.264 is used");
      console.log(`     video: ${r.hostStats.codec} via ${r.hostStats.encoder}${r.hostStats.hardware ? " (hardware)" : ""}, ` +
        `${r.hostStats.kbps} kbit/s target, limited by ${r.hostStats.limit}`);
    }
  },
  // Copy on one computer, paste on the other: text, a picture and files.
  clipboard: {
    env: { JANGKAU_AUTO_ACCEPT: "control", JANGKAU_TEST_CLIPBOARD: "1" },
    settings: { shareClipboard: true },
    check(run) {
      const r = run.result;
      assert.ok(r && r.ok && r.clipboard, "session completed");
      const c = r.clipboard;
      assert.deepEqual(c.textToHost, { kind: "text", text: "from the viewer" });
      assert.deepEqual(c.imageToHost, { kind: "image", bytes: [1, 2, 3, 4] });
      assert.deepEqual(c.filesToHost.files.map((f) => f.text), ["first", "second"]);
      assert.ok(c.filesToHost.files.every((f) => f.path.startsWith(run.downloads)), "the other computer names its own copies");
      assert.deepEqual(c.textToViewer, { kind: "text", text: "from the host" });
      assert.deepEqual(c.imageToViewer, { kind: "image", bytes: [9, 8, 7] });
      if (process.platform !== "linux") {
        // The first Ctrl+V only sent the files; the second one pasted.
        const v = process.platform === "darwin" ? "9" : "86";
        assert.equal(run.input.filter((l) => l.startsWith(`K ${v} 1`)).length, 1, "one paste reached the other computer");
      }
    }
  },
  password: {
    env: { JANGKAU_SET_PASSWORD: "unattended-pass-1", JANGKAU_AUTO_PASSWORD: "unattended-pass-1", JANGKAU_AUTO_ACCEPT: "deny" },
    check(run) {
      const r = run.result;
      assert.ok(r && r.ok, "session completed without a prompt");
      assert.equal(r.host.via, "password");
      assert.equal(r.accepted.control, true);
      assert.deepEqual(run.received, ["jangkau-test.bin"]);
    }
  },
  "wrong-password": {
    env: { JANGKAU_SET_PASSWORD: "unattended-pass-1", JANGKAU_AUTO_PASSWORD: "not-the-password", JANGKAU_AUTO_ACCEPT: "control" },
    check(run) {
      const r = run.result;
      assert.ok(r && r.ok === false, "refused");
      assert.match(r.text, /Wrong password/);
      assert.equal(r.host.sessionsStarted, 0);
      assert.deepEqual(run.input, []);
    }
  },
  "view-only": {
    env: { JANGKAU_AUTO_ACCEPT: "view" },
    check(run) {
      const r = run.result;
      assert.ok(r, "report written");
      assert.equal(r.accepted.control, false);
      assert.ok(r.statsBefore.frames >= 10, "video still flows");
      assert.deepEqual(run.input, [], "no input reached the computer");
      assert.deepEqual(run.received, [], "no file was written");
    }
  },
  // The other computer answers through the server, but no link between the two comes up.
  "no-link": {
    env: { JANGKAU_AUTO_ACCEPT: "control", JANGKAU_TEST_NO_LINK: "1" },
    check(run) {
      const r = run.result;
      assert.ok(r && r.ok === false, "reported as failed");
      assert.equal(r.failed, "No direct connection");
      assert.match(r.text, /VPN/);
      assert.match(run.output, /WARN viewer could not connect to 123456789 after [\d.]+ s: No direct connection \(no-link, .*answered=yes linked=no/);
    }
  },
  offline: {
    env: { JANGKAU_AUTO_CONNECT: "987654321" },
    settings: { pet: true },
    check(run) {
      const r = run.result;
      assert.ok(r && r.ok === false, "reported as failed");
      assert.equal(r.failed, "ID not reachable");
      assert.deepEqual(r.pet, { visible: true, mood: "sad" }, "the pet shows that it failed");
      assert.match(run.output, /WARN viewer could not connect to 987654321 .*\(peer-unavailable\).*server=yes answered=no linked=no/);
    }
  },
  // Try Again on the failed screen starts a second attempt.
  retry: {
    env: { JANGKAU_AUTO_CONNECT: "987654321", JANGKAU_TEST_RETRY: "1" },
    check(run) {
      const r = run.result;
      assert.ok(r && r.ok === false, "reported as failed");
      assert.match(r.text, /Tried 2 times/);
      assert.equal(run.output.match(/INFO viewer connecting to 987654321/g).length, 2, "connected twice");
    }
  },
  declined: {
    env: { JANGKAU_AUTO_ACCEPT: "deny" },
    check(run) {
      const r = run.result;
      assert.ok(r && r.ok === false);
      assert.match(r.text, /declined/);
      assert.equal(r.pet.visible, false, "no pet unless it is switched on");
      assert.equal(r.host.sessionsStarted, 0);
    }
  }
};

async function main() {
  const only = process.argv[2];
  const names = only ? [only] : Object.keys(SCENARIOS);
  const port = await freePort();
  let httpServer = null;
  PeerServer({ port, host: "127.0.0.1", path: "/jangkau" }, (server) => (httpServer = server));
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "jangkau-e2e-"));
  let failures = 0;
  for (const name of names) {
    const scenario = SCENARIOS[name];
    if (!scenario) throw new Error(`unknown scenario ${name}`);
    const workDir = path.join(base, name);
    const started = Date.now();
    const run = await runApp(port, scenario.env, workDir, scenario.settings);
    try {
      scenario.check(run);
      console.log(`ok   ${name} (${((Date.now() - started) / 1000).toFixed(1)} s)`);
    } catch (error) {
      failures += 1;
      console.log(`FAIL ${name}: ${error.message}`);
      console.log(JSON.stringify(run.result, null, 2));
      console.log(run.input.slice(0, 20).join("\n"));
      console.log(run.output.split("\n").filter((l) => /INFO|WARN|ERROR/.test(l)).slice(-30).join("\n"));
    }
  }
  console.log(`screenshots and logs: ${base}`);
  if (httpServer) httpServer.close();
  process.exit(failures ? 1 : 0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
