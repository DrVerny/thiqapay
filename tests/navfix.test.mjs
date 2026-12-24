import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const indexHtml = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const appJs = readFileSync(new URL("../app.js", import.meta.url), "utf8");

// Inline scripts with no src attribute, in page order. app.js loads
// between the head theme script and the main inline script, and all
// of them share one global lexical scope in the browser. A duplicate
// declaration across them is a SyntaxError that kills the whole
// inline script, which is how every nav button went dead when the
// inline script redeclared the app.js const
// DEFAULT_ASSISTANT_SERVER_URL with var.
function inlineScripts(html) {
  return [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
}

function topLevelDeclarations(src) {
  const found = new Map();
  for (const m of src.matchAll(/^(const|let|var|function|class)\s+([A-Za-z_$][\w$]*)/gm)) {
    if (!found.has(m[2])) found.set(m[2], []);
    found.get(m[2]).push(m[1]);
  }
  return found;
}

test("app.js plus inline scripts compile together with no duplicate declaration", () => {
  const scripts = inlineScripts(indexHtml);
  assert.ok(scripts.length >= 2, "head script and main inline script found");
  const main = scripts[scripts.length - 1];
  assert.match(main, /function go\(id\)/, "main inline script defines go()");
  const combined = scripts[0] + "\n;\n" + appJs + "\n;\n" + scripts.slice(1).join("\n;\n");
  assert.doesNotThrow(
    () => new vm.Script(combined, { filename: "app-plus-inline.js" }),
    "combined compile must not throw a duplicate declaration SyntaxError"
  );
});

test("no top level name is declared in both app.js and the inline script", () => {
  const appDecls = topLevelDeclarations(appJs);
  const inlineDecls = topLevelDeclarations(inlineScripts(indexHtml).join("\n"));
  const overlap = [...appDecls.keys()].filter((name) => inlineDecls.has(name));
  assert.deepEqual(
    overlap,
    [],
    "duplicate top level declarations across app.js and inline script: " +
      overlap.map((n) => n + " app=" + appDecls.get(n) + " inline=" + inlineDecls.get(n)).join(", ")
  );
  // Lexical declarations are the fatal kind, name them explicitly.
  for (const [name, kinds] of appDecls) {
    if (kinds.some((k) => k === "const" || k === "let" || k === "class")) {
      assert.equal(inlineDecls.has(name), false, "inline script redeclares app.js lexical " + name);
    }
  }
  for (const [name, kinds] of inlineDecls) {
    if (kinds.some((k) => k === "const" || k === "let" || k === "class")) {
      assert.equal(appDecls.has(name), false, "app.js redeclares inline lexical " + name);
    }
  }
});

test("inline script uses the app.js default server const through a safe fallback name", () => {
  assert.match(appJs, /const DEFAULT_ASSISTANT_SERVER_URL = "https:\/\/thiqapay-assistant\.onrender\.com";/);
  assert.doesNotMatch(indexHtml, /(?:var|let|const|function|class)\s+DEFAULT_ASSISTANT_SERVER_URL/);
  assert.match(indexHtml, /var assistantDefaultServerUrl='https:\/\/thiqapay-assistant\.onrender\.com';/);
  assert.match(indexHtml, /try\{if\(DEFAULT_ASSISTANT_SERVER_URL\)assistantDefaultServerUrl=DEFAULT_ASSISTANT_SERVER_URL;\}catch\(e\)\{\}/);
  assert.match(indexHtml, /Laser Blue server connected by default: '\+assistantDefaultServerUrl/);
});

test("bottom nav, Receive and Decrypt buttons all call defined handlers", () => {
  for (const [id, target] of [
    ["nav-home", "home"],
    ["nav-receive", "receive"],
    ["nav-exchange", "exchange"],
    ["nav-bills", "bills"],
    ["nav-assistant", "assistant"],
    ["nav-history", "history-card"]
  ]) {
    assert.match(indexHtml, new RegExp('id="' + id + '"[^>]*onclick="go\\(\'' + target + '\'\\)"'), id);
  }
  assert.match(indexHtml, /id="receive-payment-btn"[^>]*onclick="go\('receive'\)">Receive payment<\/button>/);
  assert.match(indexHtml, /id="decrypt-balance-btn"[^>]*onclick="decryptBalance\(\)">Decrypt my balance<\/button>/);
  assert.match(indexHtml, /function go\(id\)\{/);
  assert.match(indexHtml, /function showPanel\(index\)\{/);
  assert.match(indexHtml, /function decryptBalance\(\)\{/);
  assert.match(indexHtml, /receive-decrypt-navfix-international-bills-connected-hide-connect-exact-amount-merchant-main-customer-pay-darklog-customer-qr-scan-amount-shown-horizontal-joined-one-app-paste-first-customer-fixall-link-encoding-2026-12-24/);
});

test("no em or en dashes in index.html", () => {
  assert.doesNotMatch(indexHtml, /[\u2014\u2013]/);
});
