"use strict";

// Self-hosted connection server for Jangkau (a PeerJS server).
// It only introduces computers to each other; screens, input and files never pass through it.

const { PeerServer } = require("peer");

const port = Number(process.env.PORT) || 9000;
const path = process.env.PEER_PATH || "/jangkau";
const key = process.env.PEER_KEY || "peerjs";

const server = PeerServer(
  {
    port,
    path,
    key,
    proxied: process.env.PROXIED === "1",
    allow_discovery: false,
    alive_timeout: 60000,
    concurrent_limit: Number(process.env.CONCURRENT_LIMIT) || 5000
  },
  () => console.log(`Jangkau connection server on port ${port}, path ${path}`)
);

let online = 0;
server.on("connection", () => {
  online += 1;
});
server.on("disconnect", () => {
  online = Math.max(0, online - 1);
});
setInterval(() => console.log(`${new Date().toISOString()} computers online: ${online}`), 10 * 60 * 1000).unref();
