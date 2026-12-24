import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const indexHtml = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const payHtml = readFileSync(new URL("../index.html", import.meta.url), "utf8"); // customer pay mode, joined app
const sealHtml = readFileSync(new URL("../seal.html", import.meta.url), "utf8");

function rule(html, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = html.match(new RegExp(escaped + "\\{([^}]*)\\}"));
  assert.ok(match, "missing CSS rule " + selector);
  return match[1];
}

test("merchant log is readable in light and dark mode", () => {
  assert.match(indexHtml, /--soft:#f4f8fc/);
  assert.match(indexHtml, /html\[data-theme="dark"\]\{[^}]*--soft:#12181f/);
  const light = rule(indexHtml, "#merchant-out p");
  assert.match(light, /background:var\(--soft\)/);
  assert.match(light, /color:var\(--ink\)/);
  const dark = rule(indexHtml, 'html[data-theme="dark"] #merchant-out p');
  assert.match(dark, /background:#12181f/);
  assert.match(dark, /color:#eef4fa/);
  assert.doesNotMatch(indexHtml, /#merchant-out p\{[^}]*background:var\(--soft,#f4f8fc\)/);
});

test("all index log, status and receipt boxes have dark readable overrides", () => {
  const darkBoxes = [
    ".confirm",
    ".receipt",
    ".warnbox",
    ".intl-estimate",
    ".rate",
    ".verifystatus"
  ];
  for (const selector of darkBoxes) {
    const light = rule(indexHtml, selector);
    assert.match(light, /color:var\(--ink\)/, selector + " light text");
    const dark = rule(indexHtml, 'html[data-theme="dark"] ' + selector);
    assert.match(dark, /background:#(12181f|1c2a14|2a2410)/, selector + " dark surface");
    assert.match(dark, /color:#eef4fa/, selector + " dark text");
  }
  assert.match(rule(indexHtml, "#history p"), /color:var\(--ink\)/);
  assert.match(indexHtml, /html\[data-theme="dark"\] #merchant-out,html\[data-theme="dark"\] #history p\{color:#eef4fa\}/);
  assert.match(rule(indexHtml, ".secretcode"), /background:var\(--soft\);color:var\(--ink\)/);
  assert.match(rule(indexHtml, ".backupcodes code"), /background:var\(--soft\);color:var\(--ink\)/);
  for (const id of ["assistant-server-status", "logo-status", "pin-status", "profile-status", "theme-status", "totp-status", "verify-status"]) {
    assert.match(indexHtml, new RegExp("#" + id + "[,{]"), id + " status colour rule");
  }
});

test("customer pay log is readable in light and dark mode", () => {
  const light = rule(payHtml, "#cust-out p");
  assert.match(light, /background:var\(--soft\)/);
  assert.match(light, /color:var\(--ink\)/);
  const dark = rule(payHtml, 'html[data-theme="dark"] #cust-out p');
  assert.match(dark, /background:#12181f/);
  assert.match(dark, /color:#eef4fa/);
  assert.match(rule(payHtml, "#pay-status"), /color:var\(--muted\)/);
});

test("seal redirect is readable in both themes and markers bumped", () => {
  assert.match(sealHtml, /body\{[^}]*background:#f4f8fc;color:#123A5A/);
  assert.match(sealHtml, /html\[data-theme="dark"\] body\{background:#101418;color:#eef4fa\}/);
  for (const html of [indexHtml, payHtml, sealHtml]) {
    assert.match(html, /merchant-main-customer-pay-darklog-customer-qr-scan-amount-shown-horizontal-joined-one-app-paste-first-customer-fixall-link-encoding-2026-12-24/);
    assert.doesNotMatch(html, /[\u2013\u2014]/);
  }
});
