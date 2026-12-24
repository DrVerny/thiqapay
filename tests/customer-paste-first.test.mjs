import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (name) => readFileSync(new URL("../" + name, import.meta.url), "utf8");
const indexHtml = read("index.html");
const payHtml = read("pay.html");
const sealHtml = read("seal.html");
const paySrc = read("pay-src.js");
const scanPanel = indexHtml.slice(
  indexHtml.indexOf('id="panel-scan"'),
  indexHtml.indexOf('id="panel-connect"')
);

test("paste pay link card is first in customer panel, before amount and scan", () => {
  const pasteCard = scanPanel.indexOf('id="paste-link-card"');
  const pasteLabel = scanPanel.indexOf("Paste merchant pay link here");
  const pasteInput = scanPanel.indexOf('id="paste-link"');
  const useButton = scanPanel.indexOf('id="use-link-btn"');
  const amountCard = scanPanel.indexOf('id="amount-to-pay-card"');
  const scanButton = scanPanel.indexOf('id="scan-qr-btn"');
  assert.ok(pasteCard >= 0 && pasteCard < amountCard, "paste card before amount card");
  assert.ok(pasteLabel > pasteCard && pasteLabel < pasteInput, "big paste label above input");
  assert.ok(pasteInput < useButton && useButton < amountCard, "input and Use this link before amount");
  assert.ok(amountCard < scanButton, "amount before Scan merchant QR alternative");
  assert.match(scanPanel, /Cannot scan\? Paste the pay link the merchant sent you, then tap Use this link\./);
  assert.match(scanPanel, /<label for="paste-link">Paste merchant pay link here<\/label>/);
  assert.match(scanPanel, /id="use-link-btn"[^>]*onclick="usePastedLink\(\)">Use this link<\/button>/);
  assert.match(scanPanel, /Or scan merchant QR/);
  assert.match(indexHtml, /\.pastecard label\{font-size:19px/);
  assert.match(indexHtml, /#paste-link\{[^}]*touch-action:manipulation;[^}]*-webkit-user-select:text;user-select:text\}/);
});

test("customer mode opens on Paste / Scan panel 0, saved hash cannot hide paste", () => {
  assert.match(indexHtml, /Always open customer pay on panel 0, Paste \/ Scan/);
  assert.match(indexHtml, /goPayPanel\(0\);\s*\}\)\(\);\s*initMode\(\);/);
  assert.doesNotMatch(indexHtml, /var startIndex=payPanelNames\.indexOf\(startHash\);/);
  // Switching to customer with no request also returns to panel 0.
  assert.match(indexHtml, /if\(mode==='customer'&&!new URLSearchParams\(location\.search\)\.get\('request'\)&&typeof goPayPanel==='function'\)\{goPayPanel\(0\);\}/);
  assert.match(indexHtml, /id="nav-scan"[^>]*onclick="goPayPanel\(0\)"><span class="nic"><svg viewBox="0 0 24 24"/);
  assert.match(indexHtml, /Paste \/ Scan<\/button>/);
});

test("panel scrolls vertically and paste tap focus is not swallowed by swipe", () => {
  assert.match(indexHtml, /\.panel\{[^}]*overflow-y:auto;overflow-x:hidden;[^}]*-webkit-overflow-scrolling:touch;[^}]*touch-action:pan-y/);
  assert.match(indexHtml, /if\(e\.target\.closest\('button,a,\[role="button"\],input,select,textarea,label,video'\)\)return;/);
  assert.match(indexHtml, /suppressClick=false;\s*if\(document\.documentElement\.dataset\.mode!=='customer'\)return;/);
  assert.match(paySrc, /pasteInput\.addEventListener\("keydown"/);
  assert.match(paySrc, /Paste the merchant pay link at the top, or scan the merchant QR code below\./);
  assert.doesNotMatch(paySrc, /paste[^"\n]*below instead/i);
});

test("paste-first markers bumped, no long dashes", () => {
  for (const html of [indexHtml, payHtml, sealHtml]) {
    assert.match(html, /joined-one-app-paste-first-customer-fixall-link-encoding-2026-12-24/);
  }
  for (const src of [indexHtml, paySrc]) {
    assert.doesNotMatch(src, /[\u2013\u2014]/);
  }
});
