import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const app = require("../app.js");
const indexHtml = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const payHtml = readFileSync(new URL("../index.html", import.meta.url), "utf8"); // customer pay mode, joined app
const appJs = readFileSync(new URL("../app.js", import.meta.url), "utf8");
const coreSrc = readFileSync(new URL("../thiqa-seal-core.mjs", import.meta.url), "utf8");
const paySrc = readFileSync(new URL("../pay-src.js", import.meta.url), "utf8");
const merchantSrc = readFileSync(new URL("../merchant-src.js", import.meta.url), "utf8");

test("connect buttons say exactly Connect wallet", () => {
  assert.match(payHtml, /onclick="payConnect\(\)">Connect wallet<\/button>/);
  assert.doesNotMatch(payHtml, /Connect MetaMask/);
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
  for (const src of [appJs, coreSrc]) {
    assert.match(src, /eth_requestAccounts/);
    assert.match(src, /wallet_switchEthereumChain/);
    assert.match(src, /method: "personal_sign"/);
    assert.match(src, /Signed in\./);
    assert.match(src, /Not signed in\./);
    assert.match(src, /Tap Connect wallet again/);
  }
  // Customer pay screen verifies by recovering the signer address locally.
  assert.match(coreSrc, /ethers\.verifyMessage\(message, signature\)/);
  // Merchant bundle reuses the main app sign in, never a second one.
  assert.match(merchantSrc, /window\.thiqapaySignedInAccount/);
  assert.match(merchantSrc, /await window\.connectWallet\(\)/);
  assert.doesNotMatch(merchantSrc, /personal_sign/);
});

test("sealed actions are gated on signed in, page load never pops sign in", () => {
  assert.match(coreSrc, /async function ensure\(expectedAccount\)/);
  assert.match(coreSrc, /state\.signedInAccount\.toLowerCase\(\) === state\.account\.toLowerCase\(\)/);
  for (const fn of ["getTestTokens", "paySealed"]) {
    const at = paySrc.indexOf("window." + fn);
    assert.ok(at >= 0, fn);
    assert.match(paySrc.slice(at, at + 900), /await session\.ensure\(\)/);
  }
  for (const fn of ["merchantCreateSealed", "merchantFinalizeSealed", "merchantDecryptTakings"]) {
    const at = merchantSrc.indexOf("window." + fn);
    assert.ok(at >= 0, fn);
    assert.match(merchantSrc.slice(at, at + 1800), /await ensureMerchant\(\)/, fn);
  }
  // No connect or sign call at module top level after the handlers.
  const tail = paySrc.slice(paySrc.indexOf("session.updateConnectVisibility();\n// The merchant link"));
  assert.doesNotMatch(tail, /session\.connect\(\)|personal_sign/);
  // Main app auto reconnect only reads accounts, it does not sign.
  const auto = indexHtml.slice(indexHtml.indexOf("eth_accounts"));
  assert.doesNotMatch(auto.slice(0, 400), /personal_sign|connectWallet/);
  assert.match(auto.slice(0, 400), /Tap Connect wallet to sign in/);
});
