"use strict";

// Unattended access: the host keeps only a scrypt-derived key, never the password.
// A viewer proves it knows the password by answering a one-time challenge, so the
// password itself never crosses the network and a recorded answer cannot be replayed.

const crypto = require("crypto");

const PARAMS = Object.freeze({ N: 16384, r: 8, p: 1, keylen: 32 });
const LABEL = "jangkau-auth-v1";
const MIN_LENGTH = 8;
const MAX_LENGTH = 128;

function validatePassword(password) {
  if (typeof password !== "string") return "Password is missing.";
  if (password.length < MIN_LENGTH) return `Use at least ${MIN_LENGTH} characters.`;
  if (password.length > MAX_LENGTH) return `Use at most ${MAX_LENGTH} characters.`;
  return null;
}

function scrypt(password, saltHex, params) {
  const { N, r, p, keylen } = { ...PARAMS, ...params };
  if (![8192, 16384, 32768, 65536].includes(N) || r !== 8 || p !== 1 || keylen !== 32) {
    return Promise.reject(new Error("unsupported key parameters"));
  }
  return new Promise((resolve, reject) => {
    crypto.scrypt(password.normalize("NFKC"), Buffer.from(saltHex, "hex"), keylen, { N, r, p, maxmem: 128 * N * r * 2 }, (error, key) => {
      if (error) reject(error);
      else resolve(key);
    });
  });
}

async function createVerifier(password) {
  const problem = validatePassword(password);
  if (problem) throw new Error(problem);
  const salt = crypto.randomBytes(16).toString("hex");
  const key = await scrypt(password, salt, PARAMS);
  return { salt, key: key.toString("hex"), N: PARAMS.N, r: PARAMS.r, p: PARAMS.p };
}

function newNonce() {
  return crypto.randomBytes(32).toString("hex");
}

function proofFromKey(keyBuffer, nonce, hostPeer, viewerPeer) {
  return crypto
    .createHmac("sha256", keyBuffer)
    .update(`${LABEL}|${nonce}|${hostPeer}|${viewerPeer}`)
    .digest("hex");
}

async function proofFromPassword(password, challenge, hostPeer, viewerPeer) {
  const key = await scrypt(password, challenge.salt, { N: challenge.N, r: challenge.r, p: challenge.p });
  return proofFromKey(key, challenge.nonce, hostPeer, viewerPeer);
}

function verifyProof(verifier, nonce, hostPeer, viewerPeer, proof) {
  if (!verifier || typeof proof !== "string" || !/^[0-9a-f]{64}$/.test(proof)) return false;
  const expected = Buffer.from(proofFromKey(Buffer.from(verifier.key, "hex"), nonce, hostPeer, viewerPeer), "hex");
  const given = Buffer.from(proof, "hex");
  return expected.length === given.length && crypto.timingSafeEqual(expected, given);
}

// Wrong passwords lock unattended access for a while, so an ID alone is not
// enough to guess a password over the network.
class AttemptLimiter {
  constructor(max = 5, windowMs = 10 * 60 * 1000) {
    this.max = max;
    this.windowMs = windowMs;
    this.failures = [];
  }

  prune(now) {
    this.failures = this.failures.filter((time) => now - time < this.windowMs);
  }

  locked(now = Date.now()) {
    this.prune(now);
    return this.failures.length >= this.max;
  }

  fail(now = Date.now()) {
    this.prune(now);
    this.failures.push(now);
  }

  reset() {
    this.failures = [];
  }
}

module.exports = {
  PARAMS,
  AttemptLimiter,
  createVerifier,
  newNonce,
  proofFromPassword,
  validatePassword,
  verifyProof
};
