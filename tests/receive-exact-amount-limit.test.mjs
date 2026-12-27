import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";

const require = createRequire(import.meta.url);
const indexHtml = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const merchantSrc = readFileSync(new URL("../merchant-src.js", import.meta.url), "utf8");

function freshApp() {
  globalThis.window = {};
  globalThis.document = { getElementById: () => null, addEventListener: () => {} };
  globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  delete require.cache[require.resolve("../app.js")];
  return require("../app.js");
}

test("huge receive amount is rejected before wallet or chain", () => {
  const app = freshApp();
  assert.throws(
    () => app.sealedMicroFromAmount("9999999999997", "USDT"),
    /Maximum sealed request is 1,000,000 cUSDCMock/
  );
  assert.equal(app.formatSealedMicro(app.sealedMicroFromAmount("5000", "NGN")), "3.225806");
  assert.equal(app.formatSealedMicro(app.sealedMicroFromAmount("2", "BNB")), "1300");
  assert.equal(app.formatSealedMicro(app.sealedMicroFromAmount("1000000", "USDT")), "1000000");
});

test("receive UI disables create on invalid amount and labels next reference", () => {
  assert.match(indexHtml, /receive-exact-amount-limit/);
  assert.match(indexHtml, /sealedMicroFromAmount\(amountText,cur\)/);
  assert.match(indexHtml, /createBtn\.disabled=true/);
  assert.match(indexHtml, /id="merchant-reference-label"/);
  assert.match(merchantSrc, /Next reference code, auto-generated/);
  assert.match(merchantSrc, /window\.sealedMicroFromAmount\(amountText, cur\)/);
  assert.doesNotMatch(merchantSrc, /parseFloat\(document\.getElementById\("amt"\)/);
});

test("QR renders one square image and panels are isolated", () => {
  assert.match(indexHtml, /#qr:has\(img\) canvas,#qr:has\(img\) table/);
  assert.match(indexHtml, /#qr img,#seal-qr img\{[^}]*width:220px;height:220px/);
  assert.match(indexHtml, /\.panel\{[^}]*isolation:isolate;transform:translateZ\(0\)/);
});
