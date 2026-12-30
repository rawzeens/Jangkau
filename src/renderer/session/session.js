"use strict";

// Viewer side: reaches one remote computer by its ID, shows its screen and,
// when allowed, sends mouse, keyboard, clipboard and files to it.

const P = window.JangkauProtocol;
const api = window.session;
const $ = (selector) => document.querySelector(selector);

const els = {
  body: document.body,
  dot: $("#dot"),
  hostName: $("#hostName"),
  hostId: $("#hostId"),
  mode: $("#mode"),
  display: $("#display"),
  quality: $("#quality"),
  cmdCtrl: $("#cmdCtrl"),
  sendFile: $("#sendFile"),
  fullscreen: $("#fullscreen"),
  disconnect: $("#disconnect"),
  stage: $("#stage"),
  video: $("#screen"),
  overlay: $("#overlay"),
  ovSpin: $("#ovSpin"),
  ovTitle: $("#ovTitle"),
  ovText: $("#ovText"),
  ovActions: $("#ovActions"),
  notice: $("#notice"),
  transfers: $("#transfers"),
  drop: $("#drop"),
  keyboard: $("#keyboard"),
  stats: $("#stats"),
  filePicker: $("#filePicker")
};

let info = null;
let peer = null;
let conn = null;
let call = null;
// How far the attempt got, for the error text and the log (see P.connectionProblem).
let online = false;
let linked = false;
let link = null;
let host = null;
let control = false;
let ended = false;
let capturing = false;
let cmdAsCtrl = true;
let answerTimer = null;
let statsTimer = null;
let hostStats = null;
let moveTimer = null;
let pendingMove = null;
let noticeTimer = null;
let noticeKind = "";
let hostWarnings = [];
const held = new Map();
// Mouse buttons sent down to the remote computer and not yet released, and where the
// pointer was last, so a release can be sent from here when the real one is lost.
const heldButtons = new Set();
let lastPoint = { x: 0.5, y: 0.5 };
// The previous press, for counting clicks in a row here (see P.clickCount).
let lastPress = null;
// The control check: a ping every second over the input channel, answered by hosts
// that list "pong" in their features. No answer for STALL_MS means input is stuck.
const STALL_MS = 2500;
let hostFeatures = [];
let pingTimer = null;
let pingSeq = 0;
const pings = new Map();
let lastPong = 0;
let inputMs = null;
let stalled = false;
let filesSending = 0;
const waiters = new Map();

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function send(msg) {
  try {
    if (conn && conn.open) conn.send(msg);
  } catch {}
}

// ---------- overlay, notices, header ----------

function overlay(stage, title, text, actions = []) {
  // A spinner while something is still happening; none once the session has failed.
  els.ovSpin.hidden = stage === "Not connected";
  els.ovTitle.textContent = title;
  els.ovText.textContent = text || "";
  els.ovActions.replaceChildren(
    ...actions.map(([label, handler, primary]) => {
      const button = document.createElement("button");
      button.textContent = label;
      if (primary) button.className = "primary";
      button.addEventListener("click", handler);
      return button;
    })
  );
  els.overlay.hidden = false;
}

function hideOverlay() {
  els.overlay.hidden = true;
}

function notice(text, ms = 6000, kind = "") {
  clearTimeout(noticeTimer);
  noticeKind = text ? kind : "";
  els.notice.textContent = text;
  els.notice.hidden = !text;
  if (text && ms) noticeTimer = setTimeout(() => (els.notice.hidden = true), ms);
}

function setDot(state) {
  els.dot.className = `dot ${state}`;
}

// The state of the link right now, without any network address.
function linkState() {
  const servers = (info && info.peer && info.peer.config && info.peer.config.iceServers) || [];
  const remote = link && link.remoteDescription;
  return {
    online,
    answered: Boolean(remote),
    linked,
    relay: servers.some((s) => [].concat(s.urls).some((url) => /^turns?:/i.test(url))),
    ice: link ? link.iceConnectionState : "none",
    local: P.candidateTypes(link && link.localDescription && link.localDescription.sdp),
    remote: P.candidateTypes(remote && remote.sdp)
  };
}

// The other computer was not reached: say which step did not work.
function failToConnect(reason) {
  const problem = P.connectionProblem(linkState());
  fail(problem.title, problem.text, `${problem.stage}, ${reason}`);
}

function fail(title, text, reason = "") {
  if (ended) return;
  ended = true;
  const report = { title, text, reason, ...linkState() };
  clearTimeout(answerTimer);
  setCapture(false);
  releaseHeld();
  stopStats();
  stopPing();
  setDot("offline");
  if (!host) els.hostName.textContent = "Not connected";
  api.disconnected(report);
  try {
    if (call) call.close();
  } catch {}
  try {
    if (conn) conn.close();
  } catch {}
  setTimeout(() => peer && !peer.destroyed && peer.destroy(), 500);
  [els.display, els.quality, els.sendFile].forEach((el) => (el.disabled = true));
  // A second failure can look exactly like the first, so say that it was tried again.
  const tried = info && info.attempt > 1 ? ` Tried ${info.attempt} times.` : "";
  overlay("Not connected", title, `${text}${tried}`, [
    ["Close", () => api.close()],
    ["Try Again", () => location.reload(), true]
  ]);
  if (info && info.test) {
    if (info.test.retry) els.ovActions.querySelector(".primary").click();
    else api.testReport({ ok: false, failed: title, text: els.ovText.textContent });
  }
}

function waitForAnswer(ms, text) {
  clearTimeout(answerTimer);
  answerTimer = setTimeout(() => (text ? fail("No answer", text) : failToConnect("timeout")), ms);
}

function renderHeader() {
  els.hostName.textContent = host ? host.hostName || "Remote computer" : "Connecting";
  els.hostId.textContent = info.formattedTarget;
  els.mode.hidden = !host || control;
  els.mode.textContent = "View Only";
  els.body.classList.toggle("control", Boolean(host && control));
  els.sendFile.disabled = !host || !control;
  els.cmdCtrl.hidden = !host || info.me.platform !== "darwin" || host.platform === "darwin";
  els.cmdCtrl.setAttribute("aria-pressed", String(cmdAsCtrl));
  if (!control) setCapture(false);
  els.keyboard.textContent = !host
    ? ""
    : !control
      ? "Viewing only"
      : capturing
        ? "Keyboard goes to the remote computer"
        : "Click the screen to control it";
}

function renderDisplays(displays, current) {
  els.display.replaceChildren(
    ...displays.map((d) => {
      const option = document.createElement("option");
      option.value = d.id;
      option.textContent = `${d.label}, ${d.width}×${d.height}`;
      return option;
    })
  );
  els.display.value = current;
  els.display.disabled = displays.length < 2;
}

// ---------- connection ----------

async function main() {
  info = await api.info();
  if (!info) return;
  cmdAsCtrl = info.prefs.cmdAsCtrl !== false;
  els.quality.value = info.prefs.quality || "balanced";
  document.title = `${info.formattedTarget} · Jangkau`;
  renderHeader();
  overlay("Connecting", `Reaching ${info.formattedTarget}`, "Looking for the other computer.", [["Cancel", () => api.close()]]);
  waitForAnswer(30000);

  peer = new Peer(undefined, info.peer);
  peer.on("open", () => {
    online = true;
    openConnection();
  });
  peer.on("call", onCall);
  peer.on("error", (error) => {
    const type = error && error.type;
    if (type === "peer-unavailable") return fail("ID not reachable", `No computer with ID ${info.formattedTarget} is online right now.`, type);
    if (["network", "socket-error", "socket-closed", "server-error"].includes(type) && host) return;
    fail("Connection problem", type === "network" || type === "socket-error" ? "Cannot reach the connection server. Check the internet connection." : `Connection error: ${type || error.message}`, type || "");
  });
  peer.on("disconnected", () => {
    if (ended) return;
    // An established session keeps running peer to peer; just get back on the server.
    setTimeout(() => {
      try {
        if (!ended && peer && !peer.destroyed && peer.disconnected) peer.reconnect();
      } catch {}
    }, 2000);
  });
}

function openConnection() {
  if (conn) return;
  conn = peer.connect(info.hostPeer, {
    reliable: true,
    serialization: "binary",
    metadata: { app: P.APP, v: P.VERSION }
  });
  // Kept here because PeerJS drops its own reference when the link fails.
  link = conn.peerConnection || null;
  conn.on("iceStateChanged", (state) => {
    if (state === "connected" || state === "completed") linked = true;
  });
  conn.on("open", () => {
    linked = true;
    send({
      t: "hello",
      v: P.VERSION,
      name: info.me.name,
      from: info.me.id,
      platform: info.me.platform,
      auth: info.hasPassword ? "password" : "ask"
    });
  });
  conn.on("data", (msg) => {
    if (msg && typeof msg === "object") onMessage(msg);
  });
  conn.on("close", () => fail("Session ended", host ? "The connection to the other computer closed." : "The other computer closed the connection."));
  conn.on("error", (error) => {
    if (host) return;
    if (error.type === "negotiation-failed") return failToConnect(error.type);
    fail("Connection problem", `Could not open a connection: ${error.type || error.message}`, error.type || "");
  });
}

function onCall(incoming) {
  const meta = incoming.metadata || {};
  if (!conn || incoming.peer !== conn.peer || meta.app !== P.APP) return incoming.close();
  if (call) {
    try {
      call.close();
    } catch {}
  }
  call = incoming;
  call.answer(undefined, { sdpTransform: (sdp) => P.tuneVideoSdp(sdp, P.startKbps(els.quality.value)) });
  call.on("stream", (stream) => {
    lowLatency(incoming);
    els.video.srcObject = stream;
    els.video.play().catch(() => {});
  });
  call.on("close", () => {
    if (call === incoming) fail("Session ended", "The picture from the other computer stopped.");
  });
  call.on("error", () => {});
}

// Show each frame as soon as it is decoded instead of buffering for smoothness:
// for remote control, a picture that keeps up with the mouse matters more.
function lowLatency(mediaCall) {
  const pc = mediaCall && mediaCall.peerConnection;
  if (!pc) return;
  for (const receiver of pc.getReceivers()) {
    if (!receiver.track || receiver.track.kind !== "video") continue;
    try {
      receiver.playoutDelayHint = 0;
    } catch {}
    try {
      receiver.jitterBufferTarget = 0;
    } catch {}
  }
}

function cleanStats(msg) {
  const text = (value, max) => String(value || "").replace(/[^\w .,()/+-]/g, "").slice(0, max);
  const count = (value) => (Number.isFinite(Number(value)) ? Math.max(0, Math.round(Number(value))) : 0);
  return {
    codec: text(msg.codec, 16),
    encoder: text(msg.encoder, 48),
    hardware: msg.hardware === true,
    limit: text(msg.limit, 16),
    fps: count(msg.fps),
    kbps: count(msg.kbps),
    availableKbps: count(msg.availableKbps),
    encodeMs: count(msg.encodeMs)
  };
}

async function onMessage(msg) {
  switch (msg.t) {
    case "challenge": {
      overlay("Connecting", "Checking password", `Signing in to ${info.formattedTarget}.`, [["Cancel", () => api.close()]]);
      const answer = await api.authProof(
        { salt: msg.salt, nonce: msg.nonce, N: msg.N, r: msg.r, p: msg.p },
        peer.id
      );
      if (!answer || !answer.ok) return fail("Not connected", "Could not answer the password check.");
      send({ t: "proof", proof: answer.proof });
      break;
    }
    case "waiting":
      overlay(
        "Waiting",
        "Waiting for approval",
        `Someone at ${info.formattedTarget} has to accept.${msg.note === "no-password-set" ? " No unattended password is set there, so they were asked instead." : ""}`,
        [["Cancel", () => api.close()]]
      );
      waitForAnswer(40000, "Nobody answered on the other computer.");
      break;
    case "denied":
      fail("Not connected", P.DENY_TEXT[msg.reason] || P.DENY_TEXT["bad-request"]);
      break;
    case "stats":
      hostStats = cleanStats(msg);
      break;
    case "accepted":
      clearTimeout(answerTimer);
      host = {
        hostName: String(msg.hostName || "Remote computer").slice(0, 48),
        hostId: String(msg.hostId || ""),
        platform: String(msg.platform || ""),
        displays: Array.isArray(msg.displays) ? msg.displays : [],
        displayId: msg.displayId,
        clipboard: Boolean(msg.clipboard)
      };
      control = Boolean(msg.control);
      setDot("online");
      renderHeader();
      renderDisplays(host.displays, host.displayId);
      els.quality.disabled = false;
      api.connected({ name: host.hostName, platform: host.platform });
      overlay("Connected", host.hostName, "Waiting for the first picture.");
      waitForAnswer(20000, "The other computer accepted but its screen never arrived.");
      if (els.quality.value !== "balanced") send({ t: "quality", preset: els.quality.value });
      showWarnings(msg.warnings || []);
      hostFeatures = Array.isArray(msg.features) ? msg.features.filter((f) => typeof f === "string").slice(0, 16) : [];
      startStats();
      startPing();
      break;
    case "pong":
      onPong(msg.i);
      break;
    case "warnings":
      if (host) showWarnings(msg.warnings);
      break;
    case "control":
      control = Boolean(msg.enabled);
      releaseHeld();
      renderHeader();
      notice(control ? "Control is on." : "The person at the remote computer switched control off. You can still watch.", 0);
      break;
    case "display":
      if (host) {
        host.displayId = msg.displayId;
        els.display.value = msg.displayId;
      }
      if (P.QUALITY[msg.quality]) els.quality.value = msg.quality;
      break;
    case "displays":
      if (host && Array.isArray(msg.displays)) {
        host.displays = msg.displays;
        host.displayId = msg.displayId;
        renderDisplays(host.displays, host.displayId);
      }
      break;
    case "clip":
      if (typeof msg.text === "string") api.clipIn(msg.text);
      else if (msg.image instanceof ArrayBuffer || ArrayBuffer.isView(msg.image)) api.clipIn(new Uint8Array(msg.image));
      break;
    case "clip-files-ready":
      if (!msg.ok) return notice("The files were sent, but could not be put on the other computer's clipboard. They are in Downloads › Jangkau there.", 8000);
      api.clipFilesDelivered();
      notice("Your files are on the other computer's clipboard. Paste again to place them.", 8000);
      break;
    case "file-ready":
    case "file-done":
    case "file-error": {
      const waiter = waiters.get(`${msg.fid}:${msg.t === "file-ready" ? "ready" : "done"}`) || waiters.get(`${msg.fid}:ready`) || waiters.get(`${msg.fid}:done`);
      if (waiter) waiter(msg);
      break;
    }
    case "error":
      if (msg.reason === "capture-failed") fail("Screen not shared", "The other computer could not capture its screen. On a Mac, Jangkau there needs the Screen Recording permission.");
      else if (msg.reason === "switch-failed") notice("Could not switch the picture. Still showing the previous one.");
      break;
    case "bye":
      fail("Session ended", msg.reason ? `The session ended: ${String(msg.reason).slice(0, 120)}.` : "The other side ended the session.");
      break;
    default:
      break;
  }
}

// The host sends its warnings when the session starts and again whenever they change,
// so a permission allowed (or taken away) on the remote Mac shows up here at once.
function showWarnings(warnings) {
  const next = Array.isArray(warnings) ? warnings.filter((w) => typeof w === "string").slice(0, 8) : [];
  const shown = P.warningNotice(next, hostWarnings, control);
  hostWarnings = next;
  if (shown) notice(shown.text, shown.ms, "warnings");
  else if (noticeKind === "warnings") notice("");
}

els.video.addEventListener("loadeddata", () => {
  clearTimeout(answerTimer);
  hideOverlay();
});

// ---------- control check ----------

// Once a second a ping goes over the same channel as clicks and keys. Its answer gives
// the input delay; no answer means input is stuck behind a bad line, which the picture
// (on its own connection) would not show.
function startPing() {
  stopPing();
  if (!hostFeatures.includes("pong")) return;
  lastPong = performance.now();
  pingTimer = setInterval(ping, 1000);
}

function stopPing() {
  clearInterval(pingTimer);
  pingTimer = null;
  pings.clear();
  // The session is over: no "getting through again" notice.
  if (stalled && noticeKind === "stalled") notice("");
  stalled = false;
}

function ping() {
  if (!host || !conn || !conn.open || ended) return;
  const now = performance.now();
  pingSeq += 1;
  pings.set(pingSeq, now);
  if (pings.size > 30) pings.delete(pings.keys().next().value);
  send({ t: "ping", i: pingSeq });
  setStalled(control && now - lastPong > STALL_MS);
}

function onPong(i) {
  const now = performance.now();
  if (pings.has(i)) inputMs = Math.round(now - pings.get(i));
  for (const key of [...pings.keys()]) if (key <= i) pings.delete(key);
  lastPong = now;
  setStalled(false);
}

function setStalled(next) {
  if (next === stalled) return;
  stalled = next;
  if (stalled) {
    notice(`Clicks and keys are not reaching ${host ? host.hostName : "the other computer"} right now. They go through as soon as the connection recovers.`, 0, "stalled");
  } else if (noticeKind === "stalled") {
    notice("Clicks and keys are getting through again.", 2500, "recovered");
  }
  // Moves held back while stalled: the newest goes out now.
  if (!stalled && pendingMove && !moveTimer) moveTimer = setTimeout(flushMove, 0);
}

// ---------- input ----------

function point(event, clamp) {
  const vw = els.video.videoWidth;
  const vh = els.video.videoHeight;
  if (!vw || !vh) return null;
  const rect = els.video.getBoundingClientRect();
  const scale = Math.min(rect.width / vw, rect.height / vh);
  const width = vw * scale;
  const height = vh * scale;
  const left = rect.left + (rect.width - width) / 2;
  const top = rect.top + (rect.height - height) / 2;
  let x = (event.clientX - left) / width;
  let y = (event.clientY - top) / height;
  if (!clamp && (x < 0 || x > 1 || y < 0 || y > 1)) return null;
  x = Math.max(0, Math.min(1, x));
  y = Math.max(0, Math.min(1, y));
  return { x: Math.round(x * 100000) / 100000, y: Math.round(y * 100000) / 100000 };
}

function canControl() {
  return Boolean(host && control && !ended && conn && conn.open);
}

function setCapture(on) {
  const next = Boolean(on && canControl());
  if (next === capturing) return;
  capturing = next;
  els.stage.classList.toggle("capturing", capturing);
  // A focused toolbar button would otherwise react to Enter or Space as well.
  if (capturing && document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
  if (!capturing) releaseHeld();
  api.setCapture(capturing);
  if (host) renderHeader();
}

// Bytes waiting to leave on the input channel before pointer moves are held back.
const MOVE_BACKLOG = 4096;

function backedUp() {
  if (!conn) return false;
  const bytes = conn.dataChannel ? conn.dataChannel.bufferedAmount : 0;
  return stalled || conn.bufferSize > 0 || (!filesSending && bytes > MOVE_BACKLOG);
}

// Pointer moves only matter while they are fresh. While the channel is backed up or the
// other computer is not answering, keep just the newest position and send it once the
// line is clear, instead of queueing moves that would all replay late, in a burst.
function flushMove() {
  moveTimer = null;
  if (!pendingMove) return;
  if (backedUp()) {
    moveTimer = setTimeout(flushMove, 30);
    return;
  }
  send({ t: "in", a: "move", ...pendingMove });
  pendingMove = null;
}

// Before a press or release, which carries its own position: send the waiting move if
// the line is clear, otherwise drop it, so no older position can follow the press.
function settleMove() {
  clearTimeout(moveTimer);
  moveTimer = null;
  if (pendingMove && !backedUp()) send({ t: "in", a: "move", ...pendingMove });
  pendingMove = null;
}

// Every pointer event says which buttons are really down here (`buttons`). One still
// held for the remote computer lost its mouse-up (focus moved mid-click, say); left
// alone, every move there becomes a drag that selects whatever the pointer crosses.
function releaseStaleButtons(buttons, p) {
  const stale = P.staleButtons(heldButtons, buttons);
  if (!stale.length) return;
  settleMove();
  for (const b of stale) {
    heldButtons.delete(b);
    send({ t: "in", a: "up", b, ...(p || lastPoint) });
  }
}

function releaseButtons() {
  if (!heldButtons.size) return;
  settleMove();
  for (const b of heldButtons) send({ t: "in", a: "up", b, ...lastPoint });
  heldButtons.clear();
}

els.video.addEventListener("pointermove", (event) => {
  if (!canControl()) return;
  const p = point(event, heldButtons.size > 0);
  if (!p) return;
  releaseStaleButtons(event.buttons, p);
  lastPoint = p;
  // The host checks the button state too, in case a release went missing on the way.
  pendingMove = { ...p, bs: event.buttons };
  if (!moveTimer) moveTimer = setTimeout(flushMove, 8);
});

els.video.addEventListener("pointerdown", (event) => {
  if (!canControl() || event.button > 2) return;
  const p = point(event, false);
  if (!p) return;
  event.preventDefault();
  els.video.setPointerCapture(event.pointerId);
  setCapture(true);
  settleMove();
  releaseStaleModifiers(modsOf(event));
  releaseStaleButtons(event.buttons | P.BUTTON_BITS[event.button], p);
  lastPoint = p;
  heldButtons.add(event.button);
  // Clicks in a row are counted here, with this computer's clock: a slow line can bunch
  // separate clicks together on the way, and they must not land as a double-click.
  const press = { b: event.button, at: event.timeStamp, x: event.clientX, y: event.clientY };
  lastPress = { ...press, n: P.clickCount(lastPress, press) };
  send({ t: "in", a: "down", b: event.button, n: lastPress.n, ...p });
});

els.video.addEventListener("pointerup", (event) => {
  if (!canControl() || event.button > 2) return;
  const p = point(event, true);
  if (!p) return;
  settleMove();
  releaseStaleModifiers(modsOf(event));
  lastPoint = p;
  heldButtons.delete(event.button);
  const n = lastPress && lastPress.b === event.button ? lastPress.n : 1;
  send({ t: "in", a: "up", b: event.button, n, ...p });
  releaseStaleButtons(event.buttons, p);
});

// The window stopped getting this pointer (another app took it, the system cancelled
// it): whatever is still held will never see its mouse-up here.
els.video.addEventListener("pointercancel", releaseButtons);
els.video.addEventListener("lostpointercapture", releaseButtons);

els.video.addEventListener(
  "wheel",
  (event) => {
    if (!canControl()) return;
    event.preventDefault();
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 400 : 1;
    releaseStaleModifiers(modsOf(event));
    send({ t: "in", a: "wheel", dx: event.deltaX * unit, dy: event.deltaY * unit });
  },
  { passive: false }
);

els.video.addEventListener("contextmenu", (event) => event.preventDefault());
els.video.addEventListener("dragstart", (event) => event.preventDefault());

// Toolbar clicks hand the keyboard back to this window.
$("#bar").addEventListener("pointerdown", () => setCapture(false));

function mapCode(code) {
  if (cmdAsCtrl && !els.cmdCtrl.hidden) {
    if (code === "MetaLeft") return "ControlLeft";
    if (code === "MetaRight") return "ControlRight";
  }
  return code;
}

const MODIFIER_CODES = new Set([
  "ShiftLeft", "ShiftRight", "ControlLeft", "ControlRight", "AltLeft", "AltRight",
  "MetaLeft", "MetaRight", "CapsLock", "Fn", "FnLock"
]);

function modsOf(event) {
  return { shift: event.shiftKey, ctrl: event.ctrlKey, alt: event.altKey, meta: event.metaKey };
}

// Every key and mouse event says which modifiers are really down here. One still held
// for the remote computer lost its key-up (focus moved mid-shortcut, say); left alone it
// makes everything typed there come out in capitals or as ⌘ shortcuts.
function releaseStaleModifiers(mods) {
  for (const code of P.staleModifiers(held.keys(), mods)) {
    send({ t: "in", a: "key", code: held.get(code), down: false });
    held.delete(code);
  }
}

let pastingFiles = false;

// Files copied here and pasted there: send them first, put them on the other
// computer's clipboard, then the person pastes again where they want them.
async function pasteFiles(files) {
  if (pastingFiles) return;
  if (!files.length) return notice("Folders cannot be pasted yet. Copy the files inside instead.");
  pastingFiles = true;
  notice("Sending the copied files. Paste again when they arrive.");
  const results = await sendFiles(
    files.map((file, index) => ({
      name: file.name,
      size: file.size,
      slice: (start, end) => ({
        arrayBuffer: async () => {
          const data = await api.clipFile(index, start, Math.min(end, file.size) - start);
          // Stops a file that shrank or went away from being sent forever.
          if (!data || !data.byteLength) throw new Error("could not read the copied file");
          return data.slice().buffer;
        }
      })
    }))
  );
  pastingFiles = false;
  const fids = (results || []).filter((r) => r.ok).map((r) => r.fid);
  if (fids.length) send({ t: "clip-files", fids });
}

api.onKey(({ code, down, mods, files }) => {
  if (!canControl() || !capturing) return;
  if (files && host.clipboard && hostFeatures.includes("clip-files")) {
    pasteFiles(files).catch((error) => {
      pastingFiles = false;
      notice(`Could not send the copied files: ${error.message}`);
    });
    return;
  }
  if (!MODIFIER_CODES.has(code)) releaseStaleModifiers(mods);
  if (down) {
    const sent = held.get(code) || mapCode(code);
    held.set(code, sent);
    send({ t: "in", a: "key", code: sent, down: true });
  } else {
    const sent = held.get(code) || mapCode(code);
    held.delete(code);
    send({ t: "in", a: "key", code: sent, down: false });
    // macOS does not report the release of a key pressed together with ⌘ (⌘C, ⌘V, …),
    // so letting go of ⌘ lets go of those keys on the remote computer too.
    if (code === "MetaLeft" || code === "MetaRight") {
      for (const [other, otherSent] of held) {
        if (MODIFIER_CODES.has(other)) continue;
        held.delete(other);
        send({ t: "in", a: "key", code: otherSent, down: false });
      }
    }
  }
});

// While the keyboard goes to the remote computer, keys must not also act on this
// window: Enter or Space on a focused button, Tab moving the focus, and so on.
for (const type of ["keydown", "keypress", "keyup"]) {
  window.addEventListener(
    type,
    (event) => {
      if (!capturing) return;
      event.preventDefault();
      event.stopPropagation();
    },
    true
  );
}

function releaseHeld() {
  for (const sent of held.values()) send({ t: "in", a: "key", code: sent, down: false });
  held.clear();
  releaseButtons();
}

api.onBlur(() => setCapture(false));
api.onClip((data) => {
  if (!canControl() || !host || !host.clipboard) return;
  if (typeof data === "string") send({ t: "clip", text: data });
  else if (hostFeatures.includes("clip-image")) send({ t: "clip", image: data });
});

// ---------- toolbar ----------

els.display.addEventListener("change", () => {
  setCapture(false);
  send({ t: "display", id: els.display.value });
});
els.quality.addEventListener("change", () => {
  send({ t: "quality", preset: els.quality.value });
  api.savePrefs({ quality: els.quality.value });
});
els.cmdCtrl.addEventListener("click", () => {
  releaseHeld();
  cmdAsCtrl = !cmdAsCtrl;
  api.savePrefs({ cmdAsCtrl });
  renderHeader();
});
els.fullscreen.addEventListener("click", () => api.fullscreen());
function showFullScreen(on) {
  els.body.classList.toggle("fullscreen", Boolean(on));
  els.body.classList.remove("peek");
  els.fullscreen.textContent = on ? "Exit Full Screen" : "Full Screen";
}
api.onFullScreen(showFullScreen);
els.disconnect.addEventListener("click", () => {
  send({ t: "bye" });
  setTimeout(() => api.close(), 150);
});
document.addEventListener("pointermove", (event) => {
  if (!els.body.classList.contains("fullscreen")) return;
  if (event.clientY <= 4) els.body.classList.add("peek");
  else if (event.clientY > 64) els.body.classList.remove("peek");
});

// ---------- files ----------

function waitFor(fid, kind) {
  return new Promise((resolve) => waiters.set(`${fid}:${kind}`, (msg) => {
    waiters.delete(`${fid}:${kind}`);
    resolve(msg);
  }));
}

function transferRow(name, size) {
  const row = document.createElement("div");
  row.className = "transfer";
  const title = document.createElement("div");
  title.className = "name";
  const label = document.createElement("span");
  label.textContent = name;
  const state = document.createElement("span");
  state.textContent = "0%";
  title.append(label, state);
  const meter = document.createElement("div");
  meter.className = "meter";
  const bar = document.createElement("i");
  meter.append(bar);
  row.append(title, meter);
  els.transfers.append(row);
  return {
    progress(sent) {
      const pct = size ? Math.floor((sent / size) * 100) : 100;
      bar.style.width = `${pct}%`;
      state.textContent = `${pct}%`;
    },
    done(savedAs) {
      row.classList.add("done");
      bar.style.width = "100%";
      state.textContent = "Sent";
      label.textContent = savedAs || name;
      setTimeout(() => row.remove(), 8000);
    },
    failed(reason) {
      row.classList.add("failed");
      state.textContent = reason;
      setTimeout(() => row.remove(), 12000);
    }
  };
}

async function sendOneFile(file) {
  filesSending += 1;
  try {
    return await sendFileChunks(file);
  } finally {
    filesSending -= 1;
  }
}

async function sendFileChunks(file) {
  const fid = Math.random().toString(36).slice(2, 12);
  const row = transferRow(file.name, file.size);
  const ready = waitFor(fid, "ready");
  send({ t: "file-begin", fid, name: file.name, size: file.size });
  const answer = await Promise.race([ready, sleep(15000).then(() => ({ t: "file-error", reason: "no answer" }))]);
  if (answer.t !== "file-ready") {
    waiters.delete(`${fid}:ready`);
    row.failed(answer.reason === "too-large" ? "Too large" : "Refused");
    return { ok: false, reason: answer.reason };
  }
  let offset = 0;
  while (offset < file.size) {
    if (!canControl()) {
      send({ t: "file-abort", fid });
      row.failed("Stopped");
      return { ok: false, reason: "stopped" };
    }
    // Keep the channel short so clicks and keys, queued behind the file, stay responsive.
    while (conn && ((conn.dataChannel && conn.dataChannel.bufferedAmount > 256 * 1024) || conn.bufferSize > 8)) await sleep(15);
    const chunk = await file.slice(offset, offset + P.FILE_CHUNK).arrayBuffer();
    send({ t: "file-chunk", fid, data: chunk });
    offset += chunk.byteLength;
    row.progress(offset);
  }
  const done = waitFor(fid, "done");
  send({ t: "file-end", fid });
  const result = await Promise.race([done, sleep(60000).then(() => ({ t: "file-error", reason: "no answer" }))]);
  if (result.t === "file-done") {
    row.done(result.name);
    return { ok: true, name: result.name, fid };
  }
  waiters.delete(`${fid}:done`);
  row.failed("Failed");
  return { ok: false, reason: result.reason };
}

let fileQueue = Promise.resolve();
function sendFiles(files) {
  const list = [...files];
  if (!list.length) return fileQueue;
  if (!canControl()) {
    notice("Files can only be sent while you control the remote computer.");
    return fileQueue;
  }
  fileQueue = fileQueue.then(async () => {
    const results = [];
    for (const file of list) results.push(await sendOneFile(file).catch((error) => ({ ok: false, reason: error.message })));
    return results;
  });
  return fileQueue;
}

els.sendFile.addEventListener("click", () => els.filePicker.click());
els.filePicker.addEventListener("change", () => {
  sendFiles(els.filePicker.files);
  els.filePicker.value = "";
});
let dragDepth = 0;
els.stage.addEventListener("dragenter", (event) => {
  event.preventDefault();
  dragDepth += 1;
  if (canControl()) els.drop.hidden = false;
});
els.stage.addEventListener("dragover", (event) => event.preventDefault());
els.stage.addEventListener("dragleave", () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (!dragDepth) els.drop.hidden = true;
});
els.stage.addEventListener("drop", (event) => {
  event.preventDefault();
  dragDepth = 0;
  els.drop.hidden = true;
  sendFiles(event.dataTransfer.files);
});

// ---------- stats ----------

async function readStats() {
  const pc = call && call.peerConnection;
  if (!pc) return null;
  const report = await pc.getStats();
  const out = { rtt: null, fps: null, width: null, height: null, relay: false, frames: 0, decoder: "", decodeMs: 0, bufferMs: 0 };
  report.forEach((s) => {
    if (s.type === "candidate-pair" && s.state === "succeeded" && s.nominated) {
      if (typeof s.currentRoundTripTime === "number") out.rtt = Math.round(s.currentRoundTripTime * 1000);
      const local = report.get(s.localCandidateId);
      if (local && local.candidateType === "relay") out.relay = true;
    }
    if (s.type === "inbound-rtp" && s.kind === "video") {
      out.fps = s.framesPerSecond || null;
      out.width = s.frameWidth || null;
      out.height = s.frameHeight || null;
      out.frames = s.framesDecoded || 0;
      out.decoder = s.decoderImplementation || "";
      if (s.framesDecoded) out.decodeMs = Math.round((s.totalDecodeTime / s.framesDecoded) * 1000);
      if (s.jitterBufferEmittedCount) out.bufferMs = Math.round((s.jitterBufferDelay / s.jitterBufferEmittedCount) * 1000);
    }
  });
  return out;
}

function startStats() {
  stopStats();
  statsTimer = setInterval(async () => {
    const s = await readStats().catch(() => null);
    if (!s) return;
    const h = hostStats;
    const limits = { bandwidth: "slowed by the network", cpu: "slowed by the other computer's processor" };
    const parts = [
      s.rtt !== null ? `${s.rtt} ms` : null,
      inputMs !== null ? `input ${inputMs} ms` : null,
      s.fps ? `${Math.round(s.fps)} fps` : null,
      s.width ? `${s.width}×${s.height}` : null,
      s.relay ? "relayed" : "direct",
      h && h.codec ? `${h.codec}${h.hardware ? " hw" : ""}` : null,
      h && limits[h.limit] ? limits[h.limit] : null
    ].filter(Boolean);
    els.stats.replaceChildren(
      ...parts.map((part) => {
        const span = document.createElement("span");
        span.textContent = part;
        return span;
      })
    );
    els.stats.title = [
      h ? `Encoder: ${h.codec || "?"} ${h.encoder || "?"}${h.hardware ? " (hardware)" : ""}, ${h.encodeMs} ms per frame` : null,
      h ? `Sending ${h.kbps} of ${h.availableKbps} kbit/s available, ${h.fps} fps, limited by ${h.limit}` : null,
      `Decoder: ${s.decoder || "?"}, ${s.decodeMs} ms per frame, buffer ${s.bufferMs} ms`,
      inputMs !== null ? `Input: clicks and keys reach the other computer and back in ${inputMs} ms` : null
    ]
      .filter(Boolean)
      .join("\n");
  }, 2000);
}

function stopStats() {
  clearInterval(statsTimer);
  statsTimer = null;
}

// ---------- automated test (development checkouts only) ----------

// Test only: copy on one side, expect it on the other.
async function testClipboard() {
  const get = (side) => api.testClipboard("get", side);
  const set = (side, content) => api.testClipboard("set", side, content);
  const until = async (side, kind) => {
    for (let i = 0; i < 40; i += 1) {
      const now = await get(side);
      if (now && now.kind === kind) return now;
      await sleep(100);
    }
    return null;
  };
  const result = {};
  await set("viewer", { kind: "text", text: "from the viewer" });
  result.textToHost = await until("host", "text");
  await set("viewer", { kind: "image", bytes: [1, 2, 3, 4] });
  result.imageToHost = await until("host", "image");
  await set("viewer", { kind: "files", files: [{ name: "copied one.txt", text: "first" }, { name: "copied two.txt", text: "second" }] });
  await api.testClipboard("paste");
  result.filesToHost = await until("host", "files");
  await sleep(300);
  await api.testClipboard("paste");
  await set("host", { kind: "text", text: "from the host" });
  result.textToViewer = await until("viewer", "text");
  await set("host", { kind: "image", bytes: [9, 8, 7] });
  result.imageToViewer = await until("viewer", "image");
  return result;
}

async function runTest() {
  let clipboard = null;
  const started = Date.now();
  while (Date.now() - started < 20000) {
    const s = await readStats().catch(() => null);
    if (s && s.frames >= 10 && els.video.videoWidth) break;
    await sleep(250);
  }
  const before = await readStats().catch(() => null);
  const accepted = { control, platform: host && host.platform, displays: host ? host.displays.length : 0, clipboard: host && host.clipboard };
  // Keys through the real window path first: Enter and A, each pressed and released.
  // Turning capture off releases held keys, so look before that: none may be left.
  let keysStillHeld = null;
  let buttonsStillHeld = null;
  let stall = null;
  if (control) {
    setCapture(true);
    await api.testKeys();
    await sleep(300);
    keysStillHeld = [...held.keys()];
    // Then the mouse: pressed in the picture, its release lost, moved again.
    const rect = els.video.getBoundingClientRect();
    await api.testMouse(Math.round(rect.left + rect.width * 0.3), Math.round(rect.top + rect.height * 0.3));
    await sleep(300);
    buttonsStillHeld = [...heldButtons];
    // A double-click, a pause, one more click: counted here, sent with each press.
    await api.testClicks(Math.round(rect.left + rect.width * 0.5), Math.round(rect.top + rect.height * 0.5));
    await sleep(300);
    // The control check: no answer for too long marks input as stuck, says so and holds
    // moves back; the next answer clears it and the newest move goes out.
    lastPong = performance.now() - STALL_MS - 1;
    ping();
    stall = { stalled, notice: els.notice.hidden ? "" : els.notice.textContent };
    pendingMove = { x: 0.1, y: 0.1, bs: 0 };
    flushMove();
    stall.moveHeld = Boolean(pendingMove);
    await sleep(1500);
    stall.recovered = !stalled;
    stall.moveSent = !pendingMove;
    if (info.test.clipboard) clipboard = await testClipboard();
    setCapture(false);
  }
  send({ t: "in", a: "move", x: 0.5, y: 0.5 });
  send({ t: "in", a: "down", b: 0, x: 0.25, y: 0.75 });
  send({ t: "in", a: "up", b: 0, x: 0.25, y: 0.75 });
  send({ t: "in", a: "wheel", dx: 0, dy: 100 });
  send({ t: "in", a: "key", code: "ShiftLeft", down: true });
  send({ t: "in", a: "key", code: "KeyA", down: true });
  send({ t: "in", a: "key", code: "KeyA", down: false });
  send({ t: "in", a: "key", code: "ShiftLeft", down: false });
  const bytes = new Uint8Array(200 * 1024);
  for (let i = 0; i < bytes.length; i += 1) bytes[i] = (i * 31 + 7) % 251;
  const files = await sendFiles([new File([bytes], "jangkau-test.bin")]);
  els.quality.value = "low";
  els.quality.dispatchEvent(new Event("change"));
  await sleep(1500);
  const after = await readStats().catch(() => null);
  // The full-screen layout: the picture must fill the window, also while the toolbar peeks in.
  const size = (el) => {
    const rect = el.getBoundingClientRect();
    return [Math.round(rect.width), Math.round(rect.height)];
  };
  showFullScreen(true);
  const fullScreen = { window: [window.innerWidth, window.innerHeight], stage: size(els.stage), video: size(els.video) };
  els.body.classList.add("peek");
  fullScreen.peekStage = size(els.stage);
  fullScreen.peekBar = size($("#bar"));
  showFullScreen(false);
  api.testReport({
    clipboard,
    ok: Boolean(before && before.frames >= 10 && files && files[0] && files[0].ok),
    accepted,
    video: { width: els.video.videoWidth, height: els.video.videoHeight },
    statsBefore: before,
    statsAfter: after,
    quality: els.quality.value,
    keysStillHeld,
    buttonsStillHeld,
    inputMs,
    hostFeatures,
    stall,
    hostStats,
    fullScreen,
    files
  });
}

main()
  .then(() => {
    if (info && info.test) {
      const wait = setInterval(() => {
        if (els.video.videoWidth && host) {
          clearInterval(wait);
          runTest().catch((error) => api.testReport({ ok: false, error: error.message }));
        }
      }, 200);
    }
  })
  .catch((error) => fail("Could not start", error.message));
