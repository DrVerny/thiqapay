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
  assert.match(indexHtml, /standard-icons-seal-balance-again/);
});

test("seal balance again clears decrypted number and requires wallet decrypt", () => {
  assert.match(indexHtml, /id="seal-balance-btn"[^>]*onclick="sealBalanceAgain\(\)"/);
  assert.match(indexHtml, /Seal balance again/);
  assert.match(indexHtml, /sessionStorage\.removeItem\('thiqapay-decrypted-balance'\)/);
  assert.match(indexHtml, /Balance sealed again\. The decrypted number is cleared from this screen and this browser session/);
  assert.match(indexHtml, /Balance is sealed\. Tap Decrypt my balance and sign with your merchant wallet to show it again/);
  assert.doesNotMatch(indexHtml, /Tap the eye to show it again/);
  assert.match(merchantSrc, /updateBalancePrivacyControls/);
});
