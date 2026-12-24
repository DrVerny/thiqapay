import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isZeroHandle, formatTakings, friendlyDecryptError, ZERO_HANDLE } from "../seal-decrypt.mjs";

const indexHtml = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const sealHtml = readFileSync(new URL("../seal.html", import.meta.url), "utf8");
const sealSrc = readFileSync(new URL("../seal-src.js", import.meta.url), "utf8");

test("Receive payment button has id and slides to receive panel", () => {
  assert.match(indexHtml, /id="receive-payment-btn"[^>]*onclick="go\('receive'\)">Receive payment<\/button>/);
  assert.match(indexHtml, /id="panel-receive"/);
});

test("swipe tracking never starts from buttons or links and suppressClick resets", () => {
  assert.match(indexHtml, /suppressClick=false;\s*\n\s*if\(e\.target\.closest\('button,a,\[role="button"\],input,select,textarea,label'\)\)return;/);
});

test("Decrypt my balance button opens seal decrypt flow", () => {
  assert.match(indexHtml, /id="decrypt-balance-btn"[^>]*onclick="decryptBalance\(\)">Decrypt my balance<\/button>/);
  assert.match(indexHtml, /location\.href='seal\.html\?decrypt=1'/);
  assert.doesNotMatch(indexHtml, /0\.00 is still a placeholder here/);
});

test("decrypted balance is session only, never localStorage", () => {
  assert.match(indexHtml, /sessionStorage\.getItem\('thiqapay-decrypted-balance'\)/);
  assert.match(sealSrc, /sessionStorage\.setItem\("thiqapay-decrypted-balance"/);
  assert.doesNotMatch(indexHtml + sealSrc, /localStorage\.(getItem|setItem)\(['"]thiqapay-decrypted-balance/);
  assert.match(indexHtml, /id="balance-value">0\.00</);
});

test("seal page has clear decrypt section and exact Connect wallet", () => {
  assert.match(sealHtml, /id="decrypt-card"/);
  assert.match(sealHtml, /id="decrypt-btn"[^>]*onclick="decryptTakings\(\)">Decrypt my balance<\/button>/);
  assert.match(sealHtml, /onclick="sealConnect\(\)">Connect wallet<\/button>/);
  assert.match(sealSrc, /qs\.get\("decrypt"\) === "1"/);
});

test("decrypt uses myTakings handle and Zama SDK decryptValues", () => {
  assert.match(sealSrc, /"function myTakings\(\) view returns \(bytes32\)"/);
  assert.match(sealSrc, /await thiqa\.myTakings\(\)/);
  assert.match(sealSrc, /sdk\.decryption\.decryptValues\(\[\{ encryptedValue: handle, contractAddress: THIQA \}\]\)/);
  assert.match(sealSrc, /await ensure\(\);[\s\S]*?myTakings/);
  assert.match(sealSrc, /isZeroHandle\(handle\)/);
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
  for (const src of [indexHtml, sealHtml, sealSrc]) assert.doesNotMatch(src, /[—–]/);
});
