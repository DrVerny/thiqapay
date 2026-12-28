import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const read = (name) => readFileSync(new URL("../" + name, import.meta.url), "utf8");
const indexHtml = read("index.html");
const appJs = read("app.js");
const paySrc = read("pay-src.js");
const coreSrc = read("thiqa-seal-core.mjs");
const customerHtml = indexHtml.slice(indexHtml.indexOf('id="customer-mode"'), indexHtml.indexOf('id="pin-lock"'));

test("every customer control handler exists, no dead buttons", () => {
  const handlers = [...customerHtml.matchAll(/onclick="([A-Za-z_$][\w$]*)\(/g)].map((m) => m[1]);
  assert.ok(handlers.length >= 14, handlers.join(","));
  const sources = indexHtml + "\n" + appJs + "\n" + paySrc;
  for (const name of new Set(handlers)) {
    const defined = new RegExp("function " + name + "\\(|window\\." + name + " =|(?:^|\\n)(?:async )?" + name + " =").test(sources);
    assert.ok(defined, name + " handler defined");
  }
  for (const id of ["use-link-btn", "scan-qr-btn", "scan-stop-btn", "pay-connect-btn", "check-status-btn", "mint-btn", "pay-sealed-btn", "finalize-btn", "nav-scan", "nav-connect", "nav-pay"]) {
    assert.match(customerHtml, new RegExp('id="' + id + '"'), id);
  }
  for (const id of ["paste-link", "reference", "request", "amount"]) {
    assert.match(customerHtml, new RegExp('<input id="' + id + '"'), id + " input");
  }
});

test("request and reference editable for manual typing, edit resets stale state", () => {
  assert.doesNotMatch(customerHtml, /id="(request|reference)"[^>]*readonly/);
  assert.match(customerHtml, /id="request" type="text" inputmode="numeric"/);
  assert.match(customerHtml, /Reference code, from the merchant link, editable/);
  assert.match(paySrc, /for \(const id of \["request", "reference"\]\)/);
  assert.match(paySrc, /session\.resetFinalize\(requestId\);/);
  assert.match(paySrc, /setFinalizeButton\(false\);/);
  assert.match(paySrc, /setBusy\("pay-sealed-btn", false\);/);
  assert.match(paySrc, /Tap Check request status to confirm it on chain before paying/);
});

test("errors visible on the panel the customer is on", () => {
  assert.match(customerHtml, /id="paste-status" class="custstatus" aria-live="polite"/);
  assert.match(customerHtml, /id="connect-status" class="custstatus" aria-live="polite"/);
  assert.match(paySrc, /for \(const id of \["paste-status", "connect-status"\]\)/);
  assert.match(paySrc, /paste the merchant pay link in the box at the top first/);
  assert.match(indexHtml, /html\[data-theme="dark"\] \.custstatus\{color:#a9bccb\}/);
});

test("busy states stop double taps on connect, status, mint and pay", () => {
  for (const id of ["pay-connect-btn", "check-status-btn", "mint-btn", "pay-sealed-btn"]) {
    assert.match(paySrc, new RegExp('setBusy\\("' + id + '", true'), id + " busy");
  }
  assert.match(paySrc, /setBusy\("pay-sealed-btn", true, "Paid into escrow"\)/);
  assert.match(paySrc, /mintRunning = false;[\s\S]*?setBusy\("mint-btn", false\);/);
});

test("connect sign in hide scoped, switch and disconnect wired", () => {
  assert.match(customerHtml, /data-connect-scope="customer" id="pay-connect-btn" onclick="payConnect\(\)">Connect wallet<\/button>/);
  assert.match(customerHtml, /onclick="paySwitchWallet\(\)">Switch wallet/);
  assert.match(customerHtml, /onclick="payDisconnectWallet\(\)">Disconnect/);
  assert.match(coreSrc, /btn\.style\.display = signedIn \? "none" : "";/);
  assert.match(coreSrc, /personal_sign/);
  assert.match(coreSrc, /accountsChanged/);
  assert.match(coreSrc, /chainChanged/);
});

test("amount shown prefill edit, mint exact, pay sealed, finalize retry", () => {
  assert.match(paySrc, /showAmountToPay\(parsed\.amount, parsed\.currency, parsed\.display\)/);
  assert.match(paySrc, /You edited the amount\. Mint and pay use this exact amount\./);
  assert.match(paySrc, /const micro = amountMicro\(\); \/\/ Exact amount only, never double\./);
  assert.match(paySrc, /confidentialTransferAndCall/);
  assert.match(coreSrc, /retryPublicDecrypt/);
  assert.match(customerHtml, /Finalize payment/);
});

test("horizontal panels, bottom nav, next back, vertical scroll, tappable", () => {
  for (const n of [0, 1, 2]) assert.match(customerHtml, new RegExp('onclick="goPayPanel\\(' + n + '\\)"'));
  assert.match(indexHtml, /\.panel\{[^}]*overflow-y:auto/);
  assert.match(indexHtml, /e\.target\.closest\('button,a,\[role="button"\],input,select,textarea,label,video'\)/);
  const ids = [...indexHtml.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(ids.filter((id, i) => ids.indexOf(id) !== i))], []);
  const inline = [...indexHtml.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  assert.doesNotThrow(() => new vm.Script(inline[0] + "\n;\n" + appJs + "\n;\n" + inline.slice(1).join("\n;\n")));
});

test("dark and light readable customer cards and marker", () => {
  assert.match(indexHtml, /html\[data-theme="dark"\] \.amountcard\{background:#2a2410;color:#eef4fa/);
  assert.match(indexHtml, /html\[data-theme="dark"\] \.pastecard label\{color:var\(--yellow\)\}/);
  assert.match(indexHtml, /html\[data-theme="dark"\] input,html\[data-theme="dark"\] select\{background:#12181f/);
  assert.match(indexHtml, /joined-one-app-paste-first-customer-fixall-link-encoding-2026-12-24/);
  assert.doesNotMatch(indexHtml + paySrc, /[\u2013\u2014]/);
});
