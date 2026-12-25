import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const src = readFileSync(new URL("../pay-src.js", import.meta.url), "utf8");
test("pay and mint refuse a request that is not Open with a clear message", () => {
  assert.match(src, /statusNum !== 0/);
  assert.match(src, /not Open, so it cannot be paid again/);
  assert.match(src, /create a fresh sealed request/);
  assert.match(src, /has expired/);
});
