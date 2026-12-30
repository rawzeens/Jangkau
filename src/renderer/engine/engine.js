"use strict";

// Host side of Jangkau. Keeps this computer registered under its ID on the
// signaling server, walks each incoming request through the main process
// (password or on-screen prompt), then streams the screen and relays input.

const P = window.JangkauProtocol;
const api = window.engine;

const OPEN_TIMEOUT_MS = 20000;
const HELLO_TIMEOUT_MS = 15000;
const HEALTH_MS = 30000;
const STATS_MS = 2000;

let peer = null;
let options = null;
let generation = 0;
let attempts = 0;
let reconnectTimer = null;
let suspended = false;
let session = null;
let restreamChain = Promise.resolve();

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const logInfo = (message) => api.log("info", message);
const logError = (message) => api.log("error", message);

function friendly(type) {
  switch (type) {
    case "network":
    case "socket-error":
    case "socket-closed":
      return "Cannot reach the connection server. Check the internet connection.";
    case "server-error":
      return "The connection server had a problem. Retrying.";
    case "unavailable-id":
      return "This ID is still registered from an earlier start. Retrying.";
    case "ssl-unavailable":
      return "The connection server needs HTTPS. Check the server settings.";
    case "browser-incompatible":
      return "WebRTC is not available.";
    default:
      return "Connection problem. Retrying.";
  }
}

function safeSend(conn, msg) {
  try {
    if (conn && conn.open) conn.send(msg);
  } catch (error) {
    logError(`send failed: ${error.message}`);
  }
}

function destroyPeer() {
  const old = peer;
  peer = null;
  if (old && !old.destroyed) old.destroy();
}

async function start() {
  const gen = ++generation;
  clearTimeout(reconnectTimer);
  reconnectTimer = null;
  options = await api.options();
  if (gen !== generation || suspended) return;
  destroyPeer();
  api.status("connecting", "");

  const next = new Peer(options.peerId, options.peer);
  peer = next;
  const openTimer = setTimeout(() => {
    if (peer === next && !next.open) scheduleReconnect("the server did not answer");
  }, OPEN_TIMEOUT_MS);

  next.on("open", () => {
    if (peer !== next) return;
    clearTimeout(openTimer);
    attempts = 0;
    api.status("online", "");
  });
  next.on("connection", (conn) => {
    if (peer !== next) return conn.close();
    handleConnection(conn);
  });
  // The host places calls; it never takes them.
  next.on("call", (call) => call.close());
  next.on("disconnected", () => {
    if (peer !== next) return;
    api.status("connecting", "Lost the connection server. Reconnecting.");
    scheduleReconnect("signaling disconnected");
  });
  next.on("close", () => {
    if (peer === next) scheduleReconnect("peer closed");
  });
  next.on("error", (error) => {
    if (peer !== next) return;
    const type = error && error.type;
    if (type === "peer-unavailable") return;
    logError(`peer error: ${type || (error && error.message)}`);
    if (type === "unavailable-id") attempts = Math.max(attempts, 3);
    api.status(next.open ? "connecting" : "offline", friendly(type));
    scheduleReconnect(type || "error");
  });
}

// While a session runs its WebRTC link survives a signaling hiccup, so only
// reconnect to the server; otherwise start over with a fresh peer.
function scheduleReconnect(reason) {
  if (suspended || reconnectTimer) return;
  const delay = Math.min(1000 * 2 ** attempts, 30000);
  attempts += 1;
  logInfo(`reconnecting in ${delay} ms (${reason})`);
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    if (!navigator.onLine) return scheduleReconnect("still offline");
    if (session && peer && !peer.destroyed && peer.disconnected) {
      try {
        peer.reconnect();
        return;
      } catch (error) {
        logError(`reconnect failed: ${error.message}`);
      }
    }
    if (session) endSession("connection lost", true);
    start().catch((error) => {
      logError(`start failed: ${error.message}`);
      scheduleReconnect("start failed");
    });
  }, delay);
}

function handleConnection(conn) {
  const meta = conn.metadata || {};
  if (meta.app !== P.APP) return conn.close();
  const connId = conn.connectionId;
  let stage = "hello";
  const helloTimer = setTimeout(() => {
    if (stage === "hello") conn.close();
  }, HELLO_TIMEOUT_MS);

  async function follow(answer) {
    if (!conn.open) {
      api.cancel(connId);
      return;
    }
    if (!answer || answer.next === "deny") {
      stage = "closed";
      safeSend(conn, { t: "denied", reason: answer ? answer.reason : "bad-request" });
      setTimeout(() => conn.close(), 400);
      return;
    }
    if (answer.next === "challenge") {
      stage = "challenge";
      safeSend(conn, { t: "challenge", ...answer.challenge });
      return;
    }
    if (answer.next === "consent") {
      stage = "consent";
      safeSend(conn, { t: "waiting", note: answer.note || null });
      follow(await api.consent(connId));
      return;
    }
    if (answer.next === "accept") {
      stage = "session";
      await beginSession(conn, answer.session);
    }
  }

  conn.on("data", async (msg) => {
    if (!msg || typeof msg !== "object") return;
    if (stage === "session") return onSessionMessage(conn, msg);
    if (stage === "hello" && msg.t === "hello") {
      clearTimeout(helloTimer);
      if (msg.v !== P.VERSION) return follow({ next: "deny", reason: "version" });
      stage = "deciding";
      follow(
        await api.hello(connId, {
          name: msg.name,
          from: msg.from,
          platform: msg.platform,
          auth: msg.auth,
          viewerPeer: conn.peer
        })
      );
    } else if (stage === "challenge" && msg.t === "proof") {
      stage = "deciding";
      follow(await api.proof(connId, String(msg.proof || "")));
    }
  });
  conn.on("close", () => {
    clearTimeout(helloTimer);
    api.cancel(connId);
    if (session && session.conn === conn) endSession("viewer left", false);
  });
  conn.on("error", (error) => logError(`data connection: ${error.type || error.message}`));
}

async function beginSession(conn, info) {
  if (session) endSession("replaced", true);
  session = {
    id: info.sessionId,
    conn,
    control: info.control,
    displays: info.displays,
    displayId: info.displayId,
    quality: "balanced",
    call: null,
    stream: null
  };
  safeSend(conn, {
    t: "accepted",
    control: info.control,
    displays: info.displays,
    displayId: info.displayId,
    hostName: info.hostName,
    hostId: info.hostId,
    platform: info.platform,
    clipboard: info.clipboard,
    warnings: info.warnings,
    // What this host understands beyond the base protocol, so a newer viewer knows
    // what to expect: "pong" answers ping, "clicks" takes the click count with presses,
    // "clip-image" takes a copied picture, "clip-files" puts sent files on the clipboard.
    features: ["pong", "clicks", "clip-image", "clip-files"]
  });
  try {
    await startStream();
  } catch (error) {
    logError(`screen capture failed: ${error.message}`);
    safeSend(conn, { t: "error", reason: "capture-failed" });
    endSession("capture failed", true);
  }
}

function fakeStream(quality) {
  const canvas = document.querySelector("#fake");
  const ctx = canvas.getContext("2d");
  let frame = 0;
  const timer = setInterval(() => {
    frame += 1;
    ctx.fillStyle = "#1f4fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect((frame * 12) % canvas.width, 300, 120, 120);
    ctx.font = "48px sans-serif";
    ctx.fillText(`Jangkau test frame ${frame}`, 40, 80);
  }, 1000 / quality.fps);
  const stream = canvas.captureStream(quality.fps);
  stream.getVideoTracks()[0].addEventListener("ended", () => clearInterval(timer));
  stream.stopFake = () => clearInterval(timer);
  return stream;
}

async function captureStream() {
  const source = await api.source(session.id, session.displayId);
  if (!source) throw new Error("display not available");
  session.displayId = source.displayId;
  const quality = P.QUALITY[session.quality] || P.QUALITY.balanced;
  if (source.sourceId === "fake") return fakeStream(quality);
  if (!source.sourceId) throw new Error("no capture source for this display");
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: {
      mandatory: {
        chromeMediaSource: "desktop",
        chromeMediaSourceId: source.sourceId,
        maxWidth: Math.min(quality.maxWidth, source.width || quality.maxWidth),
        maxHeight: Math.min(quality.maxHeight, source.height || quality.maxHeight),
        maxFrameRate: quality.fps
      }
    }
  });
  // "detail" keeps text sharp: under pressure WebRTC drops frames, not resolution.
  stream.getVideoTracks().forEach((track) => {
    track.contentHint = "detail";
  });
  return stream;
}

function stopStream(stream) {
  if (!stream) return;
  if (stream.stopFake) stream.stopFake();
  stream.getTracks().forEach((track) => track.stop());
}

function videoSender() {
  const pc = session && session.call && session.call.peerConnection;
  return pc ? pc.getSenders().find((s) => s.track && s.track.kind === "video") : null;
}

async function applyBitrate() {
  const quality = P.QUALITY[session && session.quality] || P.QUALITY.balanced;
  for (let i = 0; i < 30 && session; i += 1) {
    const sender = videoSender();
    if (sender) {
      try {
        const params = sender.getParameters();
        if (params.encodings && params.encodings.length) {
          params.encodings[0].maxBitrate = quality.bitrate;
          params.encodings[0].maxFramerate = quality.fps;
          await sender.setParameters(params);
          await preferFrameRate(sender);
          return;
        }
      } catch (error) {
        if (i === 29) logError(`bitrate not applied: ${error.message}`);
      }
    }
    await sleep(500);
  }
}

// A screen track defaults to "keep it sharp": when bandwidth or CPU runs short,
// WebRTC drops frames and the picture lags behind the mouse. "balanced" gives up
// a little sharpness instead, which keeps the picture moving.
async function preferFrameRate(sender) {
  try {
    const params = sender.getParameters();
    if (params.degradationPreference === "balanced") return;
    params.degradationPreference = "balanced";
    await sender.setParameters(params);
  } catch (error) {
    logInfo(`degradation preference not applied: ${error.message}`);
  }
}

// What the encoder is doing, for the viewer's status line and the log.
async function videoStats() {
  const pc = session && session.call && session.call.peerConnection;
  if (!pc) return null;
  const report = await pc.getStats();
  let out = null;
  let available = null;
  report.forEach((s) => {
    if (s.type === "outbound-rtp" && s.kind === "video") {
      const codec = s.codecId ? report.get(s.codecId) : null;
      out = {
        codec: codec ? String(codec.mimeType || "").replace(/^video\//i, "") : "",
        encoder: String(s.encoderImplementation || ""),
        hardware: s.powerEfficientEncoder === true,
        limit: String(s.qualityLimitationReason || "none"),
        fps: Math.round(s.framesPerSecond || 0),
        width: s.frameWidth || 0,
        height: s.frameHeight || 0,
        kbps: s.targetBitrate ? Math.round(s.targetBitrate / 1000) : 0,
        encodeMs: s.framesEncoded ? Math.round((s.totalEncodeTime / s.framesEncoded) * 1000) : 0
      };
    }
    if (s.type === "candidate-pair" && s.nominated && s.state === "succeeded" && s.availableOutgoingBitrate) {
      available = Math.round(s.availableOutgoingBitrate / 1000);
    }
  });
  if (out) out.availableKbps = available || 0;
  return out;
}

function startStatsReports(current) {
  let ticks = 0;
  clearInterval(current.statsTimer);
  current.statsTimer = setInterval(async () => {
    if (session !== current) return clearInterval(current.statsTimer);
    const stats = await videoStats().catch(() => null);
    if (!stats || session !== current) return;
    safeSend(current.conn, { t: "stats", ...stats });
    ticks += 1;
    // One line in the log once the session has settled, to help with "the picture is slow".
    if (ticks === 5) {
      logInfo(
        `video: ${stats.codec || "?"} via ${stats.encoder || "?"}${stats.hardware ? " (hardware)" : ""}, ` +
          `${stats.fps} fps ${stats.width}x${stats.height}, ${stats.kbps} of ${stats.availableKbps} kbit/s, ` +
          `encode ${stats.encodeMs} ms, limited by ${stats.limit}`
      );
    }
  }, STATS_MS);
}

async function startStream() {
  const stream = await captureStream();
  if (!session || !peer) {
    stopStream(stream);
    return;
  }
  session.stream = stream;
  const startKbps = P.startKbps(session.quality);
  const call = peer.call(session.conn.peer, stream, {
    metadata: { app: P.APP, sessionId: session.id },
    sdpTransform: (sdp) => P.tuneVideoSdp(sdp, startKbps)
  });
  if (!call) throw new Error("could not place the video call");
  session.call = call;
  call.on("close", () => {
    if (session && session.call === call) endSession("video closed", false);
  });
  call.on("error", (error) => logError(`video call: ${error.type || error.message}`));
  applyBitrate();
  startStatsReports(session);
}

// Display or quality changed: capture again and swap the track in place,
// so the viewer keeps the same call.
function queueRestream() {
  restreamChain = restreamChain.then(async () => {
    if (!session || !session.call) return;
    const current = session;
    try {
      const stream = await captureStream();
      if (session !== current) return stopStream(stream);
      const sender = videoSender();
      if (sender) await sender.replaceTrack(stream.getVideoTracks()[0]);
      stopStream(current.stream);
      current.stream = stream;
      applyBitrate();
      safeSend(current.conn, { t: "display", displayId: current.displayId, quality: current.quality });
    } catch (error) {
      logError(`switching picture failed: ${error.message}`);
      safeSend(current.conn, { t: "error", reason: "switch-failed" });
    }
  });
  return restreamChain;
}

function inputMessage(msg) {
  return {
    a: String(msg.a || ""),
    x: Number(msg.x),
    y: Number(msg.y),
    b: Number(msg.b),
    // Buttons really held on the viewer's side, with a move: lets the host drop a stuck one.
    bs: Number.isInteger(msg.bs) && msg.bs >= 0 && msg.bs < 32 ? msg.bs : undefined,
    // Clicks in a row as counted on the viewer, with a press.
    n: Number.isInteger(msg.n) && msg.n >= 1 && msg.n <= 9 ? msg.n : undefined,
    dx: Number(msg.dx),
    dy: Number(msg.dy),
    code: typeof msg.code === "string" ? msg.code.slice(0, 32) : undefined,
    down: Boolean(msg.down)
  };
}

async function onSessionMessage(conn, msg) {
  if (!session || session.conn !== conn) return;
  const id = session.id;
  switch (msg.t) {
    case "in":
      if (session.control) api.input(id, inputMessage(msg));
      break;
    case "ping":
      // Comes over the same channel as input: its answer shows whether input gets through.
      safeSend(conn, { t: "pong", i: Number.isInteger(msg.i) ? msg.i : 0 });
      break;
    case "display":
      if (session.displays.some((d) => d.id === msg.id) && msg.id !== session.displayId) {
        session.displayId = msg.id;
        queueRestream();
      }
      break;
    case "quality":
      if (P.QUALITY[msg.preset] && msg.preset !== session.quality) {
        session.quality = msg.preset;
        queueRestream();
      }
      break;
    case "clip":
      if (!session.control) break;
      if (typeof msg.text === "string") api.clipIn(id, msg.text);
      else if (msg.image instanceof ArrayBuffer || ArrayBuffer.isView(msg.image)) api.clipIn(id, new Uint8Array(msg.image));
      break;
    case "clip-files": {
      const result = await api.clipFiles(id, Array.isArray(msg.fids) ? msg.fids.map(String) : []);
      safeSend(conn, { t: "clip-files-ready", ok: Boolean(result && result.ok) });
      break;
    }
    case "file-begin": {
      const result = await api.fileBegin(id, String(msg.fid), String(msg.name || ""), Number(msg.size));
      safeSend(conn, result && result.ok ? { t: "file-ready", fid: msg.fid, name: result.name } : { t: "file-error", fid: msg.fid, reason: (result && result.reason) || "refused" });
      break;
    }
    case "file-chunk":
      if (msg.data instanceof ArrayBuffer) api.fileChunk(id, String(msg.fid), new Uint8Array(msg.data));
      else if (ArrayBuffer.isView(msg.data)) api.fileChunk(id, String(msg.fid), new Uint8Array(msg.data.buffer, msg.data.byteOffset, msg.data.byteLength));
      break;
    case "file-end": {
      const result = await api.fileEnd(id, String(msg.fid));
      safeSend(conn, result && result.ok ? { t: "file-done", fid: msg.fid, name: result.name } : { t: "file-error", fid: msg.fid, reason: (result && result.reason) || "failed" });
      break;
    }
    case "file-abort":
      api.fileAbort(id, String(msg.fid));
      break;
    case "bye":
      endSession("viewer ended the session", false);
      break;
    default:
      break;
  }
}

function endSession(reason, notifyViewer) {
  if (!session) return;
  const ending = session;
  session = null;
  clearInterval(ending.statsTimer);
  if (notifyViewer) safeSend(ending.conn, { t: "bye", reason });
  try {
    if (ending.call) ending.call.close();
  } catch {}
  stopStream(ending.stream);
  setTimeout(() => {
    try {
      ending.conn.close();
    } catch {}
  }, notifyViewer ? 400 : 0);
  api.ended(ending.id, reason);
}

api.onControl((sessionId, enabled) => {
  if (!session || session.id !== sessionId) return;
  session.control = Boolean(enabled);
  safeSend(session.conn, { t: "control", enabled: session.control });
});
api.onEnd((sessionId) => {
  if (session && session.id === sessionId) endSession("ended by the person at this computer", true);
});
api.onClip((sessionId, data) => {
  if (!session || session.id !== sessionId || !session.control) return;
  safeSend(session.conn, typeof data === "string" ? { t: "clip", text: data } : { t: "clip", image: data });
});
api.onWarnings((sessionId, warnings) => {
  if (!session || session.id !== sessionId) return;
  safeSend(session.conn, { t: "warnings", warnings });
});
api.onDisplays((sessionId, displays, displayId) => {
  if (!session || session.id !== sessionId) return;
  session.displays = displays;
  const moved = displayId !== session.displayId;
  session.displayId = displayId;
  safeSend(session.conn, { t: "displays", displays, displayId });
  if (moved) queueRestream();
});
api.onSleep(() => {
  suspended = true;
  generation += 1;
  clearTimeout(reconnectTimer);
  reconnectTimer = null;
  endSession("the remote computer went to sleep", true);
  destroyPeer();
  api.status("offline", "Asleep");
});
api.onResume(() => {
  suspended = false;
  attempts = 0;
  start().catch((error) => logError(`start after resume failed: ${error.message}`));
});

window.addEventListener("online", () => {
  if (peer && (peer.disconnected || peer.destroyed)) {
    attempts = 0;
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
    scheduleReconnect("network back");
  }
});

setInterval(() => {
  if (!suspended && !reconnectTimer && (!peer || peer.destroyed || peer.disconnected)) scheduleReconnect("health check");
}, HEALTH_MS);

start().catch((error) => {
  logError(`start failed: ${error.message}`);
  scheduleReconnect("start failed");
});
