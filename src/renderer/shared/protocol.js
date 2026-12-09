"use strict";

// Shared by the engine (host side) and the session window (viewer side).
// Messages travel over one reliable PeerJS data connection as small objects:
//   viewer → host  hello · proof · in · display · quality · clip · file-begin/chunk/end/abort · bye
//   host → viewer  challenge · waiting · denied · accepted · control · display · displays · clip
//                  file-ready/done/error · error · bye
// The picture travels separately as a PeerJS media call placed by the host.

(function () {
  const QUALITY = Object.freeze({
    low: Object.freeze({ label: "Low bandwidth", maxWidth: 1280, maxHeight: 800, fps: 15, bitrate: 1200000 }),
    balanced: Object.freeze({ label: "Balanced", maxWidth: 1920, maxHeight: 1200, fps: 30, bitrate: 4000000 }),
    sharp: Object.freeze({ label: "Sharp", maxWidth: 3840, maxHeight: 2400, fps: 30, bitrate: 12000000 })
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

  function formatId(id) {
    return String(id || "")
      .replace(/\D/g, "")
      .replace(/(\d{3})(?=\d)/g, "$1 ")
      .trim();
  }

  window.JangkauProtocol = Object.freeze({
    APP: "jangkau",
    VERSION: 1,
    FILE_CHUNK: 64 * 1024,
    QUALITY,
    DENY_TEXT,
    formatId
  });
})();
