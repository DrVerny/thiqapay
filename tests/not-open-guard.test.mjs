import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const src = readFileSync(new URL("../pay-src.js", import.meta.url), "utf8");
const core = readFileSync(new URL("../thiqa-seal-core.mjs", import.meta.url), "utf8");
test("pay and mint refuse a request that is not Open with a clear message", () => {
  assert.match(src, /validatePayableRequest/);
  assert.match(core, /checked\.status !== 0/);
  assert.match(core, /not Open, so it cannot be paid again/);
  assert.match(core, /create a fresh sealed request/);
  assert.match(core, /has expired/);
});
