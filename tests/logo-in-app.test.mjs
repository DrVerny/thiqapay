import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
test("chosen ThiqaPay logo is in the app", () => {
  assert.equal(existsSync(new URL("../logo.png", import.meta.url)), true);
  assert.doesNotMatch(html, /class="applogo"/);
  assert.match(html, /id="merchant-avatar"[^>]*><img src="logo\.png"/);
  assert.match(html, /class="rolelogo" src="logo\.png"/);
  assert.doesNotMatch(html, /class="herologo"/);
  assert.doesNotMatch(html, /\.hero:before/);
  assert.match(html, /body::before[^}]*watermark\.png/);
  assert.match(html, /html\[data-theme="dark"\] body::before/);
  assert.match(html, /Use ThiqaPay logo/);
  assert.match(html, /Add my own picture/);
  assert.match(html, /thiqapay-profile-choice/);
  assert.match(html, /rel="icon" type="image\/png" href="logo\.png"/);
});

test("ThiqaPay credit says Built by Verny", () => {
  assert.match(html, /Built by Verny/);
  assert.doesNotMatch(html, /Built by Moshood Sodiq Olasunkanmi/);
});
