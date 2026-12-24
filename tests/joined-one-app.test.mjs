import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const read = (name) => readFileSync(new URL("../" + name, import.meta.url), "utf8");
const indexHtml = read("index.html");
const appJs = read("app.js");
const merchantSrc = read("merchant-src.js");
const paySrc = read("pay-src.js");
const coreSrc = read("thiqa-seal-core.mjs");
const payHtml = read("pay.html");
const sealHtml = read("seal.html");
const readme = read("README.md");
const customerHtml = indexHtml.slice(
  indexHtml.indexOf('id="customer-mode"'),
  indexHtml.indexOf('id="pin-lock"')
);

test("first open role choice: I am a merchant, I am paying, saved mode", () => {
  assert.match(indexHtml, /id="role-choice"[^>]*aria-label="Choose how you use ThiqaPay"/);
  assert.match(indexHtml, /id="role-merchant-btn"[^>]*onclick="setMode\('merchant'\)"><b>I am a merchant<\/b>/);
  assert.match(indexHtml, /id="role-customer-btn"[^>]*onclick="setMode\('customer'\)"><b>I am paying<\/b>/);
  assert.match(indexHtml, /localStorage\.getItem\('thiqapay-mode'\)/);
  assert.match(indexHtml, /localStorage\.setItem\('thiqapay-mode',mode\)/);
  assert.match(indexHtml, /function initMode\(\)\{/);
  assert.match(indexHtml, /currentMode='choice';\s*document\.documentElement\.dataset\.mode='choice';/);
  // Role choice hides both modes and the toggle until a side is picked.
  assert.match(indexHtml, /html\[data-mode="choice"\] \.merchant-only,html\[data-mode="choice"\] \.customer-only,html\[data-mode="choice"\] #mode-toggle\{display:none!important\}/);
});

test("head script picks mode before paint: link, saved, or choice", () => {
  const head = indexHtml.match(/<script>([\s\S]*?)<\/script>/)[1];
  function run(search, saved) {
    const dataset = {};
    const store = saved ? { "thiqapay-mode": saved } : {};
    const sandbox = {
      document: { documentElement: { dataset } },
      localStorage: { getItem: (k) => store[k] || null },
      location: { search },
      URLSearchParams
    };
    vm.runInNewContext(head, sandbox);
    return dataset.mode;
  }
  assert.equal(run("", null), "choice");
  assert.equal(run("", "merchant"), "merchant");
  assert.equal(run("", "customer"), "customer");
  assert.equal(run("?mode=customer&request=6&amount=3.225806", "merchant"), "customer");
  assert.equal(run("?request=6", null), "customer");
  assert.equal(run("?mode=merchant", "customer"), "merchant");
});

test("setMode saves choice, updates toggle, hello and URL mode", () => {
  const start = indexHtml.indexOf("var currentMode=");
  const end = indexHtml.indexOf("// Swipe left or right to move between panels.");
  assert.ok(start >= 0 && end > start);
  const code = indexHtml.slice(start, end);
  const els = {};
  for (const id of ["mode-merchant-btn", "mode-customer-btn", "hello-text"]) {
    els[id] = {
      textContent: "",
      attrs: {},
      classList: { toggle(cls, on) { this[cls] = on; } },
      setAttribute(k, v) { this.attrs[k] = v; }
    };
  }
  const dataset = { mode: "choice" };
  const store = {};
  let replaced = "";
  const sandbox = {
    document: {
      documentElement: { dataset },
      getElementById: (id) => els[id] || null
    },
    localStorage: {
      getItem: (k) => store[k] || null,
      setItem: (k, v) => { store[k] = v; }
    },
    location: { href: "https://drverny.github.io/thiqapay/index.html?request=6&amount=3.225806", search: "?request=6&amount=3.225806" },
    history: { replaceState: (a, b, url) => { replaced = url; } },
    panelNames: ["home", "receive"],
    currentPanel: 0,
    payPanelNames: ["scan", "connect", "pay"],
    currentPayPanel: 0,
    URLSearchParams,
    URL
  };
  vm.runInNewContext(code + "\ninitMode();", sandbox);
  assert.equal(dataset.mode, "customer");
  assert.equal(store["thiqapay-mode"], "customer");
  assert.equal(els["mode-customer-btn"].attrs["aria-pressed"], "true");
  assert.equal(els["hello-text"].textContent, "Welcome, customer pay");
  assert.match(replaced, /mode=customer/);
  assert.match(replaced, /request=6/);
  assert.match(replaced, /amount=3\.225806/);
  vm.runInNewContext("setMode('merchant');", sandbox);
  assert.equal(dataset.mode, "merchant");
  assert.equal(store["thiqapay-mode"], "merchant");
  assert.equal(els["mode-merchant-btn"].attrs["aria-pressed"], "true");
  assert.equal(els["hello-text"].textContent, "Welcome, merchant");
});

test("mode toggle visible in both modes, each mode hides the other", () => {
  assert.match(indexHtml, /id="mode-toggle"[^>]*aria-label="Merchant or customer pay mode"/);
  assert.match(indexHtml, /id="mode-merchant-btn"[^>]*onclick="setMode\('merchant'\)">Merchant<\/button>/);
  assert.match(indexHtml, /id="mode-customer-btn"[^>]*onclick="setMode\('customer'\)">Customer pay<\/button>/);
  assert.match(indexHtml, /html\[data-mode="merchant"\] \.customer-only,html\[data-mode="merchant"\] #role-choice\{display:none!important\}/);
  assert.match(indexHtml, /html\[data-mode="customer"\] \.merchant-only,html\[data-mode="customer"\] #role-choice\{display:none!important\}/);
  assert.match(indexHtml, /class="viewport merchant-only" id="viewport"/);
  assert.match(indexHtml, /class="bottomnav merchant-only" id="merchant-nav"/);
  assert.match(indexHtml, /id="customer-mode" class="customer-only"/);
  assert.match(indexHtml, /id="customer-nav" aria-label="Customer pay steps"/);
  // Merchant panels and customer panels both live in index.html.
  for (const name of ["home", "receive", "exchange", "bills", "assistant", "history", "settings"]) {
    assert.match(indexHtml, new RegExp('id="panel-' + name + '"'), name);
  }
  for (const name of ["scan", "connect", "pay"]) {
    assert.match(customerHtml, new RegExp('id="panel-' + name + '"'), name);
  }
  assert.match(customerHtml, /id="amount-to-pay-card"/);
  assert.match(customerHtml, /Scan merchant QR/);
  assert.match(customerHtml, /Paste merchant pay link here/);
  assert.match(customerHtml, /Mint and wrap exact amount/);
  assert.match(customerHtml, /Pay sealed amount/);
  assert.doesNotMatch(customerHtml, /Create sealed request|Decrypt my balance|merchant-create/);
});

test("merchant QR and link open customer mode in same app, amount shown", () => {
  assert.match(merchantSrc, /"index\.html\?mode=customer&request=" \+ encodeURIComponent\(id\)/);
  assert.match(merchantSrc, /"&amount=" \+ encodeURIComponent\(sealedText\) \+ "&currency=cUSDCMock"/);
  assert.doesNotMatch(merchantSrc, /pay\.html\?request=/);
  assert.match(indexHtml, /function customerPayScreenUrl\(\)\{return location\.origin\+location\.pathname\.replace\(\/index\\\.html\$\/,''\)\+'index\.html\?mode=customer';\}/);
  assert.match(paySrc, /const clean = "index\.html\?mode=customer&request=" \+ encodeURIComponent\(requestId\)/);
  assert.match(paySrc, /showAmountToPay\(parsed\.amount, parsed\.currency, parsed\.display\)/);
  assert.match(paySrc, /window\.setMode\("customer"\)/);
});

test("pay.html and seal.html redirect into joined app preserving amount", () => {
  assert.match(payHtml, /qs\.set\("mode", "customer"\);[\s\S]*?location\.replace\("index\.html\?" \+ qs\.toString\(\)\)/);
  assert.doesNotMatch(payHtml, /scan-qr-btn|pay-connect-btn|Mint and wrap|pay\.js/);
  assert.match(sealHtml, /qs\.get\("decrypt"\) === "1"[\s\S]*?location\.replace\("index\.html\?mode=merchant#home"\)/);
  assert.match(sealHtml, /qs\.set\("mode", "customer"\);[\s\S]*?location\.replace\("index\.html\?" \+ qs\.toString\(\)\)/);
  assert.doesNotMatch(sealHtml, /qs\.delete\("amount"\)/);
});

test("hide Connect wallet is scoped per mode, exact mint kept", () => {
  const buttons = indexHtml.match(/<button[^>]*connect-wallet-btn[^>]*>Connect wallet<\/button>/g) || [];
  assert.equal(buttons.length, 3);
  assert.equal((indexHtml.match(/data-connect-scope="merchant"/g) || []).length, 2);
  assert.equal((indexHtml.match(/data-connect-scope="customer"/g) || []).length, 1);
  assert.match(appJs, /querySelectorAll\('\.connect-wallet-btn\[data-connect-scope="merchant"\]'\)/);
  assert.match(coreSrc, /const connectSelector = options\.connectSelector/);
  assert.match(paySrc, /connectSelector: '\.connect-wallet-btn\[data-connect-scope="customer"\]'/);
  assert.match(paySrc, /walletId: "cust-wallet", actionsId: "cust-wallet-actions"/);
  assert.match(paySrc, /const micro = amountMicro\(\); \/\/ Exact amount only, never double\./);
});

test("no duplicate ids, navfix compile with all scripts, bundles IIFE", () => {
  const ids = [...indexHtml.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
  const dupes = ids.filter((id, i) => ids.indexOf(id) !== i);
  assert.deepEqual([...new Set(dupes)], []);
  const inline = [...indexHtml.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  const combined = inline[0] + "\n;\n" + appJs + "\n;\n" + inline.slice(1).join("\n;\n");
  assert.doesNotThrow(() => new vm.Script(combined, { filename: "joined-app-plus-inline.js" }));
  assert.match(indexHtml, /<script src="merchant\.js" defer><\/script>/);
  assert.match(indexHtml, /<script src="pay\.js" defer><\/script>/);
  for (const bundle of ["merchant.js", "pay.js"]) {
    assert.match(read(bundle), /^\(\(\)=>\{|"use strict";\(\(\)=>\{/, bundle + " IIFE");
  }
});

test("dark log readable in customer mode, markers, README, no long dashes", () => {
  assert.match(indexHtml, /#cust-out p\{[^}]*background:var\(--soft\);color:var\(--ink\)/);
  assert.match(indexHtml, /html\[data-theme="dark"\] #cust-out p\{background:#12181f;color:#eef4fa/);
  assert.match(indexHtml, /html\[data-theme="dark"\] \.mode-toggle\{background:#12181f\}/);
  for (const html of [indexHtml, payHtml, sealHtml]) {
    assert.match(html, /amount-shown-horizontal-joined-one-app-paste-first-customer-fixall-2026-12-24/);
  }
  assert.match(readme, /one joined app, index\.html, one download/);
  assert.match(readme, /I am a merchant and\nI am paying/);
  assert.match(readme, /index\.html\?mode=customer&request=ID/);
  for (const src of [indexHtml, appJs, merchantSrc, paySrc, coreSrc, payHtml, sealHtml, readme]) {
    assert.doesNotMatch(src, /[\u2013\u2014]/);
  }
});
