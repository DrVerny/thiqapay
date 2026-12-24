import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const app = require("../app.js");
const indexHtml = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const sealHtml = readFileSync(new URL("../seal.html", import.meta.url), "utf8");
const appJs = readFileSync(new URL("../app.js", import.meta.url), "utf8");
const sealSrc = readFileSync(new URL("../seal-src.js", import.meta.url), "utf8");

test("connect buttons say exactly Connect wallet", () => {
  assert.match(sealHtml, /onclick="sealConnect\(\)">Connect wallet<\/button>/);
  assert.doesNotMatch(sealHtml, /Connect MetaMask/);
  assert.doesNotMatch(indexHtml, /Connect wallet to verify/);
  const buttons = indexHtml.match(/onclick="connectWallet\(\)"[^<]*<[^>]*>([^<]+)</g) || [];
  for (const b of buttons) assert.match(b, />Connect wallet</);
});

test("sign in message carries address, network, safety lines, timestamp, nonce", () => {
  const msg = app.buildSignInMessage("0x7E2aCC50d0eE6Ee27A26F7Ec8bEAf9072b853351", "abc123", "2026-12-24T09:12:00.000Z");
  assert.match(msg, /^ThiqaPay sign in/);
  assert.match(msg, /Address: 0x7E2aCC50d0eE6Ee27A26F7Ec8bEAf9072b853351/);
  assert.match(msg, /BNB testnet \(chain 97\)/);
  assert.match(msg, /Test tokens only, no real money\./);
  assert.match(msg, /This signature does not move funds\./);
  assert.match(msg, /Timestamp: 2026-12-24T09:12:00\.000Z/);
  assert.match(msg, /Nonce: abc123/);
  assert.equal(app.utf8ToHex("Thiqa"), "0x5468697161");
});

test("both connect flows pop personal_sign after chain switch", () => {
  for (const src of [appJs, sealSrc]) {
    assert.match(src, /eth_requestAccounts/);
    assert.match(src, /wallet_switchEthereumChain/);
    assert.match(src, /method: "personal_sign"/);
    assert.match(src, /Signed in\./);
    assert.match(src, /Not signed in\./);
    assert.match(src, /Tap Connect wallet again/);
  }
  // Seal page verifies by recovering the signer address locally.
  assert.match(sealSrc, /ethers\.verifyMessage\(message, signature\)/);
});

test("seal actions are gated on signed in, page load never pops sign in", () => {
  assert.match(sealSrc, /async function ensure\(\)/);
  assert.match(sealSrc, /signedInAccount\.toLowerCase\(\) === account\.toLowerCase\(\)/);
  for (const fn of ["createSealed", "getTestTokens", "paySealed", "finalizeSealed"]) {
    const at = sealSrc.indexOf("window." + fn);
    assert.ok(at >= 0, fn);
    assert.match(sealSrc.slice(at, at + 200), /await ensure\(\)/);
  }
  // No connect or sign call at module top level after the handlers.
  const tail = sealSrc.slice(sealSrc.indexOf("const qs="));
  assert.doesNotMatch(tail, /connect\(\)|personal_sign/);
  // Main app auto reconnect only reads accounts, it does not sign.
  const auto = indexHtml.slice(indexHtml.indexOf("eth_accounts"));
  assert.doesNotMatch(auto.slice(0, 400), /personal_sign|connectWallet/);
  assert.match(auto.slice(0, 400), /Tap Connect wallet to sign in/);
});
