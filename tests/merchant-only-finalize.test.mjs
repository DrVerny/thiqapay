import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const merchantSrc = readFileSync(new URL("../merchant-src.js", import.meta.url), "utf8");
const core = readFileSync(new URL("../thiqa-seal-core.mjs", import.meta.url), "utf8");
const indexHtml = readFileSync(new URL("../index.html", import.meta.url), "utf8");
test("merchant finalize requires creator wallet", () => {
  assert.match(merchantSrc, /creatorWallet\.toLowerCase\(\) !== merchantAccount\.toLowerCase\(\)/);
  assert.match(merchantSrc, /Wrong merchant wallet/);
  assert.match(merchantSrc, /A different wallet cannot finalize it in ThiqaPay/);
});
test("customer finalize also requires creator merchant wallet", () => {
  assert.match(core, /creatorWallet\.toLowerCase\(\) !== capturedAccount\.toLowerCase\(\)/);
  assert.match(core, /Merchant must finalize/);
  assert.match(indexHtml, /merchant-only-finalize-customer-can-switch-payer/);
  assert.match(indexHtml, /Only the merchant wallet that created this request can finalize it/);
});

test("customer can switch payer without changing merchant recipient", () => {
  const paySrc = readFileSync(new URL("../pay-src.js", import.meta.url), "utf8");
  assert.match(indexHtml, /Customer can switch payer wallet if this wallet does not have enough money/);
  assert.match(indexHtml, /Switching customer wallet does not change the merchant recipient/);
  assert.match(paySrc, /Paying to merchant wallet/);
  assert.match(paySrc, /That recipient cannot be changed by switching customer wallet/);
});
