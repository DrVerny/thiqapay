import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const indexHtml = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const appJs = readFileSync(new URL("../app.js", import.meta.url), "utf8");
const merchantSrc = readFileSync(new URL("../merchant-src.js", import.meta.url), "utf8");
const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");

test("ThiqaPay interface uses standard SVG icons, no emoji", () => {
  for (const [name, text] of [["index.html", indexHtml], ["app.js", appJs], ["merchant-src.js", merchantSrc], ["README.md", readme]]) {
    assert.doesNotMatch(text, /[\u{1F000}-\u{1FAFF}\u2600-\u27BF]/u, name);
  }
  assert.match(indexHtml, /class="stdicon"/);
  assert.match(indexHtml, /id="eye-btn"[^>]*><svg class="stdicon"/);
  assert.match(indexHtml, /id="theme-btn"[^>]*><svg class="stdicon"/);
  assert.match(indexHtml, /standard-icons-eye-hide-show-freely/);
});

test("eye hides and shows freely after one decrypt", () => {
  assert.doesNotMatch(indexHtml, /seal-balance-btn|Seal balance again|sealBalanceAgain/);
  assert.match(indexHtml, /standard-icons-eye-hide-show-freely/);
  assert.match(indexHtml, /balanceHidden=!balanceHidden/);
  assert.match(indexHtml, /Balance hidden\. Tap the eye to show it again\./);
  assert.match(indexHtml, /Tap the eye to hide or show it freely/);
  assert.doesNotMatch(indexHtml, /sessionStorage\.removeItem\('thiqapay-decrypted-balance'\)/);
  assert.match(merchantSrc, /updateBalancePrivacyControls/);
});
