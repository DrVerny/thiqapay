import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const read = (name) => readFileSync(new URL("../" + name, import.meta.url), "utf8");
const payHtml = read("index.html"); // customer pay mode, joined app
const paySrc = read("pay-src.js");

test("customer pay moves horizontally in three swipe panels", () => {
  assert.match(payHtml, /<div class="viewport" id="cust-viewport"><div class="track" id="cust-track">/);
  assert.match(payHtml, /\.viewport\{flex:1 1 auto;min-height:0;overflow:hidden;position:relative;touch-action:pan-y\}/);
  assert.match(payHtml, /\.track\{display:flex;height:100%;min-height:0;transition:transform \.45s/);
  assert.match(payHtml, /\.panel\{flex:0 0 100%;width:100%;height:100%;max-height:100%;min-height:0;overflow-y:auto;overflow-x:hidden/);
  assert.match(payHtml, /main\{[^}]*height:100dvh;[^}]*display:flex;flex-direction:column\}/);
  assert.match(payHtml, /body\{[^}]*overflow:hidden\}/);
  const panels = [...payHtml.matchAll(/<section class="panel" id="panel-([a-z]+)"/g)].map((m) => m[1]).filter((n) => ["scan", "connect", "pay"].includes(n));
  assert.deepEqual(panels, ["scan", "connect", "pay"]);
  // Panel contents: 1 scan/paste + amount, 2 connect + mint, 3 pay + finalize.
  const scan = payHtml.slice(payHtml.indexOf('id="panel-scan"'), payHtml.indexOf('id="panel-connect"'));
  assert.match(scan, /id="amount-to-pay-card"/);
  assert.match(scan, /id="scan-qr-btn"/);
  assert.match(scan, /id="paste-link"/);
  const connect = payHtml.slice(payHtml.indexOf('id="panel-connect"'), payHtml.indexOf('id="panel-pay"'));
  assert.match(connect, /id="pay-connect-btn"[^>]*>Connect wallet<\/button>/);
  assert.match(connect, /id="amount"/);
  assert.match(connect, /Mint and wrap exact amount/);
  const pay = payHtml.slice(payHtml.indexOf('id="panel-pay"'));
  assert.match(pay, /Pay sealed amount/);
  assert.match(pay, /id="finalize-btn"/);
  assert.match(pay, /id="cust-out"/);
});

test("bottom step nav and step buttons move horizontally", () => {
  assert.match(payHtml, /<nav class="bottomnav customer-nav" id="customer-nav" aria-label="Customer pay steps">/);
  assert.match(payHtml, /id="nav-scan"[^>]*onclick="goPayPanel\(0\)"/);
  assert.match(payHtml, /id="nav-connect"[^>]*onclick="goPayPanel\(1\)"/);
  assert.match(payHtml, /id="nav-pay"[^>]*onclick="goPayPanel\(2\)"/);
  assert.match(payHtml, /onclick="goPayPanel\(1\)">Next, connect and mint/);
  assert.match(payHtml, /onclick="goPayPanel\(2\)">Next, pay sealed/);
  assert.match(payHtml, /function goPayPanel\(index\)\{/);
  assert.match(payHtml, /track\.style\.transform='translateX\(-'\+currentPayPanel\*100\+'%\)'|track\.style\.transform='translateX\(-'\+/);
  assert.match(payHtml, /panel\.inert=\(i!==currentPayPanel\)/);
  assert.match(payHtml, /html\[data-theme="dark"\] \.bottomnav\{background:#161d25\}/);
  // Flow advances sideways: scan/paste to connect, mint to pay.
  assert.match(paySrc, /if \(advance && typeof window\.goPayPanel === "function"\) window\.goPayPanel\(1\);/);
  assert.match(paySrc, /if \(typeof window\.goPayPanel === "function"\) window\.goPayPanel\(2\);/);
});

test("swipe tracking never swallows buttons or inputs, vertical scroll inside", () => {
  assert.match(payHtml, /viewport\.addEventListener\('pointerdown'/);
  assert.match(payHtml, /suppressClick=false;\s*if\(document\.documentElement\.dataset\.mode!=='customer'\)return;\s*if\(e\.target\.closest\('button,a,\[role="button"\],input,select,textarea,label,video'\)\)return;/);
  assert.match(payHtml, /Math\.abs\(moveY\)>10&&Math\.abs\(moveY\)>=Math\.abs\(moveX\)/);
  assert.match(payHtml, /panel\.scrollTop-=\(e\.clientY-lastY\)/);
  assert.match(payHtml, /viewport\.addEventListener\('wheel'/);
  assert.match(payHtml, /suppressClick=Math\.abs\(dx\)>12;/);
  assert.match(payHtml, /e\.key==='ArrowRight'\)goPayPanel\(currentPayPanel\+1\)/);
  assert.match(payHtml, /e\.key==='ArrowLeft'\)goPayPanel\(currentPayPanel-1\)/);
  // Inline scripts compile together.
  const inline = [...payHtml.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  assert.doesNotThrow(() => new vm.Script(inline.join("\n;\n"), { filename: "pay-inline.js" }));
  assert.match(payHtml, /customer-qr-scan-amount-shown-horizontal-joined-one-app-paste-first-customer-fixall-link-encoding-2026-12-24/);
  assert.doesNotMatch(payHtml + paySrc, /[\u2013\u2014]/);
});
