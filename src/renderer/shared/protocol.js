"use strict";

// Shared by the engine (host side) and the session window (viewer side).
// Messages travel over one reliable PeerJS data connection as small objects:
//   viewer → host  hello · proof · in · ping · display · quality · clip · file-begin/chunk/end/abort · bye
//   host → viewer  challenge · waiting · denied · accepted · control · display · displays · clip
//                  warnings · stats · pong · file-ready/done/error · error · bye
// The picture travels separately as a PeerJS media call placed by the host.

(function () {
  const QUALITY = Object.freeze({
    low: Object.freeze({ label: "Low bandwidth", maxWidth: 1280, maxHeight: 800, fps: 15, bitrate: 1200000 }),
    balanced: Object.freeze({ label: "Balanced", maxWidth: 2560, maxHeight: 1600, fps: 30, bitrate: 8000000 }),
    sharp: Object.freeze({ label: "Sharp", maxWidth: 3840, maxHeight: 2400, fps: 30, bitrate: 16000000 })
  });

  const DENY_TEXT = Object.freeze({
    busy: "The other computer is already in a session.",
    declined: "The person at the other computer declined.",
    timeout: "Nobody answered on the other computer.",
    "bad-password": "Wrong password.",
    locked: "Too many wrong passwords. Unattended access there is locked for 10 minutes.",
    version: "The other computer runs a Jangkau version that cannot talk to this one. Update both.",
    cancelled: "The request was cancelled.",
    "bad-request": "The other computer refused the request."
  });

  // The kinds of network address (host, srflx, prflx, relay) offered in a session
  // description. Only the kinds: the addresses themselves stay out of the log.
  function candidateTypes(sdp) {
    const found = String(sdp || "").matchAll(/^a=candidate:.* typ (host|srflx|prflx|relay)\b/gm);
    return [...new Set([...found].map((m) => m[1]))].sort();
  }

  // Why the other computer was not reached, from how far the attempt got:
  //   online    this computer is on the connection server
  //   answered  the other computer answered through that server, so it is there
  //   linked    the direct (or relayed) link between the two came up
  //   relay     a TURN relay is set up here
  function connectionProblem({ online, answered, linked, relay }) {
    if (linked) {
      return { stage: "no-reply", title: "No answer", text: "The other computer was reached, but Jangkau there did not reply. Quit and reopen it there, then try again." };
    }
    if (answered) {
      return {
        stage: "no-link",
        title: "No direct connection",
        text: relay
          ? "The other computer was found, but no link to it could be made, not even through the TURN relay. Check the relay in Settings › Connection server, and turn off any VPN on both computers."
          : "The other computer was found, but no direct link to it could be made. A VPN such as Cloudflare WARP or a strict network on either side can cause this. Turn off any VPN on both computers and try again, or add a TURN relay in Settings › Connection server."
      };
    }
    if (online) {
      return { stage: "no-answer", title: "No answer", text: "The other computer did not answer. Check the ID, and that Jangkau is running there and online." };
    }
    return { stage: "no-server", title: "Connection problem", text: "Cannot reach the connection server. Check the internet connection." };
  }

  const WARNING_TEXT = Object.freeze({
    "screen-permission": "The remote Mac has not allowed Screen Recording for Jangkau, so you may only see its wallpaper.",
    "input-permission": "The remote Mac has not allowed Accessibility for Jangkau, so mouse and keyboard do not work.",
    "input-unavailable": "Mouse and keyboard control is not available on the remote computer."
  });
  const PERMISSION_HINT =
    "On that Mac, switch Jangkau on in System Settings › Privacy & Security. If it is already on, remove it with − and add it again.";
  const ALLOWED_TEXT = Object.freeze({
    "screen-permission": "The remote Mac now allows Screen Recording.",
    "input-permission": "The remote Mac now allows Accessibility, so mouse and keyboard work."
  });

  // What the viewer shows for the host's warnings. `previous` is the list it had before,
  // so a permission allowed during the session is announced and its warning dropped.
  // Returns null when there is nothing to say; a warning stays up (ms 0) until it changes.
  function warningNotice(current, previous, control) {
    const known = (list) => (Array.isArray(list) ? list.filter((w) => Object.prototype.hasOwnProperty.call(WARNING_TEXT, w)) : []);
    const now = known(current);
    // Without control, Accessibility no longer matters, so it is not "allowed" either.
    const allowed = known(previous).filter((w) => ALLOWED_TEXT[w] && !now.includes(w) && (control || w !== "input-permission"));
    const text = allowed.map((w) => ALLOWED_TEXT[w]).concat(now.map((w) => WARNING_TEXT[w]));
    if (now.some((w) => w.endsWith("-permission"))) text.push(PERMISSION_HINT);
    if (!text.length) return null;
    return { text: text.join(" "), ms: now.length ? 0 : 6000 };
  }

  const MODIFIER_FLAGS = Object.freeze({
    ShiftLeft: "shift",
    ShiftRight: "shift",
    ControlLeft: "ctrl",
    ControlRight: "ctrl",
    AltLeft: "alt",
    AltRight: "alt",
    MetaLeft: "meta",
    MetaRight: "meta"
  });

  // Modifiers still held down for the remote computer although the newest event from
  // this system says they are up: their key-up never arrived, so they must be let go.
  // A flag that is missing (not false) proves nothing and releases nothing.
  function staleModifiers(heldCodes, mods) {
    if (!mods || typeof mods !== "object") return [];
    return [...heldCodes].filter((code) => Object.prototype.hasOwnProperty.call(MODIFIER_FLAGS, code) && mods[MODIFIER_FLAGS[code]] === false);
  }

  // Mouse buttons as this protocol numbers them (0 left, 1 middle, 2 right) and the
  // bit each one has in a pointer event's `buttons` (1 left, 2 right, 4 middle).
  const BUTTON_BITS = Object.freeze({ 0: 1, 1: 4, 2: 2 });

  // Buttons still held down for the remote computer although `buttons`, the newest
  // state from this system, says they are up: their mouse-up never arrived. Left held,
  // every move becomes a drag there and selects whatever the pointer passes over.
  // A state that is not a number proves nothing and releases nothing.
  function staleButtons(heldButtons, buttons) {
    if (!Number.isInteger(buttons) || buttons < 0) return [];
    return [...heldButtons].filter((b) => Object.prototype.hasOwnProperty.call(BUTTON_BITS, b) && (buttons & BUTTON_BITS[b]) === 0);
  }

  // Clicks in a row are counted where the person clicks, with that computer's clock.
  // Counted on the other computer by arrival time, two separate clicks held up together
  // by a slow line would land as a double-click there.
  const CLICK = Object.freeze({ ms: 500, px: 5, max: 9 });

  // last: the previous press { b, at, x, y, n } or null; press: { b, at, x, y } with
  // `at` in milliseconds and x, y in window pixels. Returns this press's click count.
  function clickCount(last, press) {
    if (!last || !press || last.b !== press.b) return 1;
    const gap = press.at - last.at;
    if (!(gap >= 0 && gap <= CLICK.ms)) return 1;
    if (Math.abs(press.x - last.x) > CLICK.px || Math.abs(press.y - last.y) > CLICK.px) return 1;
    return Math.min(CLICK.max, (Number(last.n) || 1) + 1);
  }

  function formatId(id) {
    return String(id || "")
      .replace(/\D/g, "")
      .replace(/(\d{3})(?=\d)/g, "$1 ")
      .trim();
  }

  // First kbit/s of a session. WebRTC otherwise starts near 300 and takes many
  // seconds to climb, which shows as a slow, blurry picture at the start.
  function startKbps(preset) {
    const quality = QUALITY[preset] || QUALITY.balanced;
    return Math.min(3000, Math.round(quality.bitrate / 2000));
  }

  // Rewrites the video part of an offer or answer:
  // - H.264 first, so both ends use the graphics chip to encode and decode
  //   (VideoToolbox on a Mac, Media Foundation on Windows). VP8 and the rest stay as fallback.
  // - x-google-start-bitrate on every video codec, for a sharp picture from the first second.
  function tuneVideoSdp(sdp, kbps) {
    const eol = sdp.includes("\r\n") ? "\r\n" : "\n";
    const lines = sdp.split(eol);
    const m = lines.findIndex((line) => line.startsWith("m=video "));
    if (m < 0) return sdp;
    let end = lines.findIndex((line, i) => i > m && line.startsWith("m="));
    if (end < 0) end = lines.length;

    const names = new Map();
    const fmtp = new Map();
    for (let i = m + 1; i < end; i += 1) {
      const map = /^a=rtpmap:(\d+) ([^/]+)\//.exec(lines[i]);
      if (map) names.set(map[1], map[2].toUpperCase());
      const params = /^a=fmtp:(\d+) (.*)$/.exec(lines[i]);
      if (params) fmtp.set(params[1], { index: i, value: params[2] });
    }

    const rank = (pt) => {
      if (names.get(pt) !== "H264") return 2;
      return /packetization-mode=1/.test((fmtp.get(pt) || {}).value || "") ? 0 : 1;
    };
    const head = lines[m].split(" ").slice(0, 3);
    const payloads = lines[m].split(" ").slice(3);
    lines[m] = head
      .concat(payloads.map((pt, i) => [pt, i]).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map(([pt]) => pt))
      .join(" ");

    const rate = Math.max(100, Math.min(10000, Math.round(Number(kbps) || 0)));
    if (kbps) {
      const extra = [];
      for (const [pt, name] of names) {
        if (["RTX", "RED", "ULPFEC", "FLEXFEC-03"].includes(name)) continue;
        const current = fmtp.get(pt);
        if (current) {
          if (!current.value.includes("x-google-start-bitrate")) lines[current.index] += `;x-google-start-bitrate=${rate}`;
        } else {
          extra.push(`a=fmtp:${pt} x-google-start-bitrate=${rate}`);
        }
      }
      let at = end;
      while (at > m + 1 && lines[at - 1] === "") at -= 1;
      lines.splice(at, 0, ...extra);
    }
    return lines.join(eol);
  }

  const api = Object.freeze({
    APP: "jangkau",
    VERSION: 1,
    FILE_CHUNK: 64 * 1024,
    QUALITY,
    DENY_TEXT,
    BUTTON_BITS,
    CLICK,
    candidateTypes,
    clickCount,
    connectionProblem,
    formatId,
    staleButtons,
    staleModifiers,
    startKbps,
    tuneVideoSdp,
    warningNotice
  });
  if (typeof window !== "undefined") window.JangkauProtocol = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})();
