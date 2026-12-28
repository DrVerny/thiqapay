import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isZeroHandle, formatTakings, friendlyDecryptError, ZERO_HANDLE } from "../seal-decrypt.mjs";

const indexHtml = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const sealHtml = readFileSync(new URL("../seal.html", import.meta.url), "utf8");
const payHtml = indexHtml.slice(indexHtml.indexOf('id="customer-mode"'), indexHtml.indexOf('id="pin-lock"')); // customer pay mode only
const merchantSrc = readFileSync(new URL("../merchant-src.js", import.meta.url), "utf8");
const coreSrc = readFileSync(new URL("../thiqa-seal-core.mjs", import.meta.url), "utf8");

test("Receive payment button has id and slides to receive panel", () => {
  assert.match(indexHtml, /id="receive-payment-btn"[^>]*onclick="go\('receive'\)">Receive payment<\/button>/);
  assert.match(indexHtml, /id="panel-receive"/);
});

test("swipe tracking never starts from buttons or links and suppressClick resets", () => {
  assert.match(indexHtml, /suppressClick=false;\s*if\(document\.documentElement\.dataset\.mode!=='merchant'\)return;\s*\n\s*if\(e\.target\.closest\('button,a,\[role="button"\],input,select,textarea,label'\)\)return;/);
});

test("Decrypt my balance decrypts inside the main app, no seal trip", () => {
  assert.match(indexHtml, /id="decrypt-balance-btn"[^>]*onclick="decryptBalance\(\)">Decrypt my balance<\/button>/);
  assert.match(indexHtml, /function decryptBalance\(\)\{[^}]*merchantDecryptTakings\(\)/);
  assert.doesNotMatch(indexHtml, /seal\.html\?decrypt=1/);
  assert.match(indexHtml, /<script src="merchant\.js" defer><\/script>/);
});

test("decrypted balance is session only, never localStorage", () => {
  assert.match(indexHtml, /sessionStorage\.getItem\('thiqapay-decrypted-balance'\)/);
  assert.match(merchantSrc, /sessionStorage\.setItem\("thiqapay-decrypted-balance"/);
  assert.doesNotMatch(indexHtml + merchantSrc, /localStorage\.(getItem|setItem)\(['"]thiqapay-decrypted-balance/);
  assert.match(indexHtml, /id="balance-value">0\.00</);
});

test("no decrypt section in customer pay mode, seal.html redirects decrypt to merchant Home", () => {
  assert.doesNotMatch(payHtml, /decrypt-card|Decrypt my balance|decryptTakings/);
  assert.match(payHtml, /onclick="payConnect\(\)">Connect wallet<\/button>/);
  assert.match(sealHtml, /qs\.get\("decrypt"\) === "1"[\s\S]*?location\.replace\("index\.html\?mode=merchant#home"\)/);
});

test("decrypt uses myTakings handle and Zama SDK decryptValues in merchant bundle", () => {
  assert.match(coreSrc, /"function myTakings\(\) view returns \(bytes32\)"/);
  assert.match(merchantSrc, /await thiqa\.myTakings\(\)/);
  assert.match(merchantSrc, /merchantSdk\.decryption\.decryptValues\(\[\{ encryptedValue: handle, contractAddress: THIQA \}\]\)/);
  assert.match(merchantSrc, /await ensureMerchant\(\);[\s\S]*?myTakings/);
  assert.match(merchantSrc, /isZeroHandle\(handle\)/);
  assert.match(merchantSrc, /document\.getElementById\("balance-value"\)/);
});

test("formatTakings uses 6 decimals with at least 2 shown", () => {
  assert.equal(formatTakings(0n), "0.00");
  assert.equal(formatTakings(1500000n), "1.50");
  assert.equal(formatTakings(1234567n), "1.234567");
  assert.equal(formatTakings(5000000000n), "5,000.00");
  assert.equal(formatTakings(1n), "0.000001");
});

test("zero handle detection", () => {
  assert.equal(isZeroHandle(ZERO_HANDLE), true);
  assert.equal(isZeroHandle(""), true);
  assert.equal(isZeroHandle("0x" + "ab".repeat(32)), false);
});

test("friendly decrypt errors cover decline, ACL and gateway", () => {
  assert.match(friendlyDecryptError({ code: 4001 }), /declined the wallet decrypt signature/);
  assert.match(friendlyDecryptError(new Error("not entitled ACL")), /merchant account that received the Paid payment/);
  assert.match(friendlyDecryptError(new Error("gateway 503 not ready")), /Wait 1 minute/);
});

test("no em or en dashes in changed files", () => {
  for (const src of [indexHtml, sealHtml, payHtml, merchantSrc, coreSrc]) assert.doesNotMatch(src, /[—–]/);
});
