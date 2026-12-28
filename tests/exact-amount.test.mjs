import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const paySrc = readFileSync(new URL("../pay-src.js", import.meta.url), "utf8");
const merchantSrc = readFileSync(new URL("../merchant-src.js", import.meta.url), "utf8");
const coreSrc = readFileSync(new URL("../thiqa-seal-core.mjs", import.meta.url), "utf8");
const payHtml = readFileSync(new URL("../index.html", import.meta.url), "utf8"); // customer pay mode, joined app
const appJs = readFileSync(new URL("../app.js", import.meta.url), "utf8");
const indexHtml = readFileSync(new URL("../index.html", import.meta.url), "utf8");

function bodyOf(name, src = paySrc) {
  const start = src.indexOf("window." + name);
  assert.notEqual(start, -1, name + " exists");
  const rest = src.slice(start);
  const next = rest.indexOf("\nwindow.", 1);
  return next === -1 ? rest : rest.slice(0, next);
}

test("mint and wrap uses exact amountMicro, never double", () => {
  const body = bodyOf("getTestTokens");
  assert.match(body, /const micro = amountMicro\(\);/);
  assert.doesNotMatch(body, /amountMicro\(\)\s*\*/);
  assert.match(body, /usdc\.mint\(captured\.account, captured\.micro\)/);
  assert.match(body, /usdc\.approve\(CTOKEN, captured\.micro\)/);
  assert.match(body, /ctoken\.wrap\(captured\.account, captured\.micro\)/);
  assert.match(body, /Exact amount ready in customer wallet/);
});

test("create and pay use exact micro amount", () => {
  const pay = bodyOf("paySealed");
  assert.match(pay, /const micro = amountMicro\(\);/);
  assert.doesNotMatch(pay, /amountMicro\(\)\s*\*/);
  const create = bodyOf("merchantCreateSealed", merchantSrc);
  assert.match(create, /const micro = window\.sealedMicroFromAmount\(amountText, cur\);/);
  assert.doesNotMatch(create, /microFromValue\([^)]*\)\s*\*/);
  assert.match(coreSrc, /export function microFromValue/);
});

test("no amount doubling anywhere in pay, merchant, core, app or index", () => {
  for (const [label, src] of [["pay-src", paySrc], ["merchant-src", merchantSrc], ["core", coreSrc], ["app", appJs], ["index", indexHtml]]) {
    assert.doesNotMatch(src, /amountMicro\(\)\s*\*\s*2/, label);
    assert.doesNotMatch(src, /\*\s*2n\b/, label);
  }
});

test("customer pay copy says exact amount and marker bumped", () => {
  assert.match(payHtml, /Mint and wrap exact amount/);
  assert.match(payHtml, /mint and wrap the exact amount above, nothing extra/);
  assert.match(payHtml, /exact-amount-merchant-main-customer-pay-darklog-customer-qr-scan-amount-shown-horizontal-joined-one-app-paste-first-customer-fixall-link-encoding-2026-12-24/);
  assert.doesNotMatch(payHtml + paySrc + merchantSrc + coreSrc, /[—–]/);
});
