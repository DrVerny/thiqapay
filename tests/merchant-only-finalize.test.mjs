import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const merchantSrc = readFileSync(new URL("../merchant-src.js", import.meta.url), "utf8");
const core = readFileSync(new URL("../thiqa-seal-core.mjs", import.meta.url), "utf8");
const indexHtml = readFileSync(new URL("../index.html", import.meta.url), "utf8");
test("merchant finalize requires creator wallet", () => {
  assert.match(merchantSrc, /creatorWallet\.toLowerCase\(\) !== account\.toLowerCase\(\)/);
  assert.match(merchantSrc, /Wrong merchant wallet/);
  assert.match(merchantSrc, /A different wallet cannot finalize it in ThiqaPay/);
});
test("customer finalize also requires creator merchant wallet", () => {
  assert.match(core, /creatorWallet\.toLowerCase\(\) !== state\.account\.toLowerCase\(\)/);
  assert.match(core, /Merchant must finalize/);
  assert.match(indexHtml, /merchant-only-finalize/);
  assert.match(indexHtml, /Only the merchant wallet that created this request can finalize it/);
});
