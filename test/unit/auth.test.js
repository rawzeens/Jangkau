"use strict";

const test = require("node:test");
const assert = require("node:assert");
const auth = require("../../src/main/auth");

test("a correct password produces a proof the host accepts", async () => {
  const verifier = await auth.createVerifier("correct horse battery");
  const nonce = auth.newNonce();
  const challenge = { salt: verifier.salt, nonce, N: verifier.N, r: verifier.r, p: verifier.p };
  const proof = await auth.proofFromPassword("correct horse battery", challenge, "jangkau-123456789", "viewer-1");
  assert.ok(auth.verifyProof(verifier, nonce, "jangkau-123456789", "viewer-1", proof));
});

test("the verifier never stores the password", async () => {
  const verifier = await auth.createVerifier("correct horse battery");
  assert.ok(!JSON.stringify(verifier).includes("horse"));
});

test("wrong password, other nonce, other host or other viewer are all refused", async () => {
  const verifier = await auth.createVerifier("correct horse battery");
  const nonce = auth.newNonce();
  const challenge = { salt: verifier.salt, nonce, N: verifier.N, r: verifier.r, p: verifier.p };
  const wrong = await auth.proofFromPassword("wrong horse battery", challenge, "jangkau-123456789", "viewer-1");
  assert.ok(!auth.verifyProof(verifier, nonce, "jangkau-123456789", "viewer-1", wrong));
  const right = await auth.proofFromPassword("correct horse battery", challenge, "jangkau-123456789", "viewer-1");
  assert.ok(!auth.verifyProof(verifier, auth.newNonce(), "jangkau-123456789", "viewer-1", right), "replayed against a new nonce");
  assert.ok(!auth.verifyProof(verifier, nonce, "jangkau-987654321", "viewer-1", right), "relayed to another host");
  assert.ok(!auth.verifyProof(verifier, nonce, "jangkau-123456789", "viewer-2", right), "used by another viewer");
  assert.ok(!auth.verifyProof(verifier, nonce, "jangkau-123456789", "viewer-1", "zz"), "malformed proof");
});

test("short passwords are rejected", async () => {
  await assert.rejects(auth.createVerifier("short"));
});

test("the limiter locks after five failures and unlocks after the window", () => {
  const limiter = new auth.AttemptLimiter(5, 1000);
  for (let i = 0; i < 4; i += 1) limiter.fail(i);
  assert.equal(limiter.locked(10), false);
  limiter.fail(10);
  assert.equal(limiter.locked(11), true);
  assert.equal(limiter.locked(2000), false);
});
