import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const sealSrc = readFileSync(new URL("../seal-src.js", import.meta.url), "utf8");
const sealHtml = readFileSync(new URL("../seal.html", import.meta.url), "utf8");
const appJs = readFileSync(new URL("../app.js", import.meta.url), "utf8");
const indexHtml = readFileSync(new URL("../index.html", import.meta.url), "utf8");

function bodyOf(name) {
  const start = sealSrc.indexOf("window." + name);
  assert.notEqual(start, -1, name + " exists");
  const rest = sealSrc.slice(start);
  const next = rest.indexOf("\nwindow.", 1);
  return next === -1 ? rest : rest.slice(0, next);
}

test("mint and wrap uses exact amountMicro, never double", () => {
  const body = bodyOf("getTestTokens");
  assert.match(body, /const micro = amountMicro\(\);/);
  assert.doesNotMatch(body, /amountMicro\(\)\s*\*/);
  assert.match(body, /usdc\.mint\(account, micro\)/);
  assert.match(body, /usdc\.approve\(CTOKEN, micro\)/);
  assert.match(body, /ctoken\.wrap\(account, micro\)/);
  assert.match(body, /Exact amount ready in customer wallet/);
});

test("create and pay use exact amountMicro", () => {
  for (const name of ["createSealed", "paySealed"]) {
    const body = bodyOf(name);
    assert.match(body, /const micro = amountMicro\(\);/, name);
    assert.doesNotMatch(body, /amountMicro\(\)\s*\*/, name);
  }
});

test("no amount doubling anywhere in seal, app or index", () => {
  for (const [label, src] of [["seal-src", sealSrc], ["app", appJs], ["index", indexHtml]]) {
    assert.doesNotMatch(src, /amountMicro\(\)\s*\*\s*2/, label);
    assert.doesNotMatch(src, /\*\s*2n\b/, label);
  }
});

test("seal copy says exact amount and marker bumped", () => {
  assert.match(sealHtml, /Mint and wrap exact amount/);
  assert.match(sealHtml, /mint and wrap the exact amount above, nothing extra/);
  assert.match(sealHtml, /connected-hide-connect-exact-amount-2026-12-24/);
  assert.doesNotMatch(sealHtml + sealSrc, /[—–]/);
});
