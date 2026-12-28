import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";

const require = createRequire(import.meta.url);
const indexHtml = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const appJs = readFileSync(new URL("../app.js", import.meta.url), "utf8");
const ADDRESS = "0x7E2aCC50d0eE6Ee27A26F7Ec8bEAf9072b853351";
const FULL_REF = "GH-8841207731";
const VALID_SIG = "0x" + "cd".repeat(65);

function decodeHex(hex) {
  return Buffer.from(String(hex).slice(2), "hex").toString("utf8");
}

function mockElement(value = "") {
  const classes = new Set();
  return {
    value,
    textContent: "",
    innerHTML: "",
    disabled: false,
    style: {},
    dataset: {},
    attrs: {},
    classList: {
      toggle: (name, force) => { if (force) classes.add(name); else classes.delete(name); },
      contains: (name) => classes.has(name)
    },
    setAttribute(name, val) { this.attrs[name] = val; }
  };
}

function freshApp(ethereum) {
  const defaults = {
    "intl-country": "Ghana",
    "intl-category": "Electricity",
    "intl-biller-search": "",
    "intl-biller": "National electricity utility (demo example)",
    "intl-biller-other": "",
    "intl-ref": FULL_REF,
    "intl-amount": "1200",
    "intl-asset": "USDT",
    billtype: "Electricity",
    billto: "IKEDC - Ikeja Electric",
    "billto-other": "",
    billref: "0238111567091",
    billamt: "5000",
    billcur: "NGN"
  };
  const els = {};
  for (const id of [
    ...Object.keys(defaults),
    "intl-estimate", "intl-currency-label", "intl-bill-out", "pay-intl-bill-btn",
    "bills-nigeria", "bills-international", "bills-region-nigeria", "bills-region-international",
    "billout", "wallet", "history", "pay-bill-btn"
  ]) {
    els[id] = mockElement(defaults[id] || "");
  }
  const store = new Map();
  globalThis.window = ethereum ? { ethereum } : {};
  globalThis.document = {
    getElementById: (id) => els[id] || null,
    addEventListener: () => {}
  };
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k)
  };
  globalThis.alert = () => {};
  delete require.cache[require.resolve("../app.js")];
  const app = require("../app.js");
  return { app, els, store };
}

function mockWallet(options = {}) {
  const calls = [];
  const messages = [];
  const ethereum = {
    on: () => {},
    request: async ({ method, params }) => {
      calls.push(method);
      if (method === "eth_requestAccounts" || method === "eth_accounts") return [ADDRESS];
      if (method === "wallet_switchEthereumChain") return null;
      if (method === "eth_chainId") return "0x61";
      if (method === "personal_sign") {
        const message = decodeHex(params[0]);
        messages.push(message);
        assert.equal(params[1], ADDRESS);
        if (options.rejectBill && message.startsWith("ThiqaPay bill confirmation")) {
          const e = new Error("User rejected"); e.code = 4001; throw e;
        }
        return VALID_SIG;
      }
      throw new Error("unexpected method " + method);
    }
  };
  return { ethereum, calls, messages };
}

function history(store) {
  return JSON.parse(store.get("thiqapay-history") || "[]");
}

test("countries catalogue has at least 40 countries with local currencies", () => {
  const { app } = freshApp(null);
  assert.ok(app.INTL_BILL_COUNTRIES.length >= 40, "at least 40 countries");
  const byName = Object.fromEntries(app.INTL_BILL_COUNTRIES.map((c) => [c.name, c.currency]));
  for (const [country, currency] of [
    ["Ghana", "GHS"], ["Kenya", "KES"], ["South Africa", "ZAR"], ["Egypt", "EGP"],
    ["India", "INR"], ["Pakistan", "PKR"], ["Philippines", "PHP"], ["Malaysia", "MYR"],
    ["Mexico", "MXN"], ["Brazil", "BRL"], ["United States", "USD"], ["United Kingdom", "GBP"],
    ["Spain", "EUR"], ["Italy", "EUR"], ["United Arab Emirates", "AED"], ["Saudi Arabia", "SAR"],
    ["Turkey", "TRY"], ["Indonesia", "IDR"], ["Bangladesh", "BDT"], ["Nepal", "NPR"],
    ["Sri Lanka", "LKR"], ["Vietnam", "VND"], ["Thailand", "THB"], ["Colombia", "COP"],
    ["Peru", "PEN"], ["Argentina", "ARS"], ["Chile", "CLP"], ["Morocco", "MAD"],
    ["Senegal", "XOF"], ["Cameroon", "XAF"], ["Uganda", "UGX"], ["Tanzania", "TZS"],
    ["Rwanda", "RWF"], ["Zambia", "ZMW"], ["Ethiopia", "ETB"]
  ]) {
    assert.equal(byName[country], currency, country);
  }
  for (const c of app.INTL_BILL_COUNTRIES) {
    assert.match(c.currency, /^[A-Z]{3}$/, c.name);
    assert.ok(c.ratePerUsd > 0, c.name);
  }
});

test("categories and pay with assets include BNB and USDT", () => {
  const { app } = freshApp(null);
  assert.deepEqual(app.INTL_BILL_CATEGORIES, [
    "Electricity", "Water", "Internet", "Mobile", "Cable TV",
    "Education", "Insurance", "Government fees", "Credit card", "Other"
  ]);
  assert.deepEqual(app.INTL_BILL_ASSETS.map((a) => a.symbol), ["USDT", "USDC", "BNB", "BTC", "ETH"]);
  for (const category of app.INTL_BILL_CATEGORIES) {
    assert.ok(app.INTL_BILLERS[category].includes("Other biller"), category);
  }
});

test("demo estimate converts local amount, adds demo fee, totals crypto", () => {
  const { app } = freshApp(null);
  const usdt = app.estimateIntlBill(1200, "Ghana", "USDT");
  assert.equal(usdt.currency, "GHS");
  assert.equal(usdt.usd, 100);
  assert.equal(usdt.feeUsd, 1.5);
  assert.equal(usdt.totalUsd, 101.5);
  assert.equal(usdt.totalCrypto, 101.5);
  const bnb = app.estimateIntlBill(1200, "Ghana", "BNB");
  assert.ok(Math.abs(bnb.totalCrypto - 101.5 / 650) < 1e-12);
  assert.equal(app.estimateIntlBill(0, "Ghana", "USDT"), null);
  assert.equal(app.estimateIntlBill(100, "Atlantis", "USDT"), null);
  assert.equal(app.estimateIntlBill(100, "Ghana", "DOGE"), null);
});

test("validation requires country, category, biller, amount, reference, asset", () => {
  const { app } = freshApp(null);
  const good = {
    country: "Kenya", category: "Water", biller: "City water utility (demo example)",
    amount: 2500, reference: "ACC12345", asset: "BNB"
  };
  assert.equal(app.validateIntlBillInput(good), "");
  assert.match(app.validateIntlBillInput({ ...good, country: "" }), /country/);
  assert.match(app.validateIntlBillInput({ ...good, category: "" }), /category/);
  assert.match(app.validateIntlBillInput({ ...good, biller: "  " }), /biller/);
  assert.match(app.validateIntlBillInput({ ...good, amount: 0 }), /amount/);
  assert.match(app.validateIntlBillInput({ ...good, amount: -5 }), /amount/);
  assert.match(app.validateIntlBillInput({ ...good, reference: "" }), /reference/);
  assert.match(app.validateIntlBillInput({ ...good, asset: "" }), /USDT, USDC, BNB, BTC or ETH/);
});

test("toggle switches Nigeria and International panels, Nigeria flow preserved", () => {
  const { app, els } = freshApp(null);
  assert.match(indexHtml, /id="bills-region-nigeria"[^>]*onclick="setBillRegion\('nigeria'\)">Nigeria bills<\/button>/);
  assert.match(indexHtml, /id="bills-region-international"[^>]*onclick="setBillRegion\('international'\)">International bills<\/button>/);
  assert.match(indexHtml, /id="pay-bill-btn"[^>]*onclick="payBill\(\)">Pay bill, amount sealed<\/button>/);
  assert.match(indexHtml, /id="pay-intl-bill-btn"[^>]*onclick="payInternationalBill\(\)">Pay international bill, demo<\/button>/);

  app.setBillRegion("international");
  assert.equal(els["bills-nigeria"].style.display, "none");
  assert.equal(els["bills-international"].style.display, "block");
  assert.equal(els["bills-region-international"].attrs["aria-pressed"], "true");
  assert.equal(els["bills-region-nigeria"].attrs["aria-pressed"], "false");
  assert.match(els["intl-country"].innerHTML, /Ghana \(GHS\)/);
  assert.match(els["intl-country"].innerHTML, /Kenya \(KES\)/);
  assert.match(els["intl-estimate"].innerHTML, /Demo conversion estimate/);
  assert.match(els["intl-estimate"].innerHTML, /Demo fee \(1\.5%\): <b>1\.50 USDT<\/b>/);
  assert.match(els["intl-estimate"].innerHTML, /Total crypto estimate: <b>101\.50 USDT<\/b>/);

  app.setBillRegion("nigeria");
  assert.equal(els["bills-nigeria"].style.display, "block");
  assert.equal(els["bills-international"].style.display, "none");
  assert.equal(els["bills-region-nigeria"].attrs["aria-pressed"], "true");
});

test("honest demo and licensed partner copy is on the panel", () => {
  assert.match(indexHtml, /demo catalogue only, not live biller coverage/);
  assert.match(indexHtml, /Demo only, no real money moved/);
  assert.match(indexHtml, /licensed partner converts crypto to local currency and pays the biller locally/);
  assert.match(indexHtml, /The biller does not receive crypto/);
  assert.match(indexHtml, /Settlement time is partner dependent, not guaranteed/);
  assert.match(indexHtml, /Demo rate only, not a live quote/);
  assert.match(indexHtml, /Search biller, demo catalogue/);
  assert.match(indexHtml, /id="intl-biller-other" placeholder="Type biller name"/);
  assert.match(indexHtml, /Amount in local currency/);
  assert.match(indexHtml, /<option>USDT<\/option><option>USDC<\/option><option>BNB<\/option><option>BTC<\/option><option>ETH<\/option>/);
  assert.match(indexHtml, /navfix-international-bills-connected-hide-connect-exact-amount-merchant-main-customer-pay-darklog-customer-qr-scan-amount-shown-horizontal-joined-one-app-paste-first-customer-fixall-link-encoding-2026-12-24/);
  assert.match(indexHtml, />Connect wallet<\/button>/);
});

test("international confirmation message has country, category, biller, amount, asset, last 4 only", () => {
  const { app } = freshApp(null);
  const msg = app.buildBillConfirmationMessage(
    {
      type: "Electricity", country: "Ghana",
      to: "National electricity utility (demo example)",
      amount: 1200, currency: "GHS", asset: "BNB", refLast4: "7731"
    },
    ADDRESS, "nonce2", "2026-12-24T12:10:00.000Z"
  );
  assert.match(msg, /^ThiqaPay bill confirmation/);
  assert.match(msg, /Country: Ghana/);
  assert.match(msg, /Category: Electricity/);
  assert.match(msg, /Biller: National electricity utility \(demo example\)/);
  assert.match(msg, /Amount: 1,200 GHS/);
  assert.match(msg, /Pay with: BNB/);
  assert.match(msg, /Reference ending: 7731/);
  assert.doesNotMatch(msg, new RegExp(FULL_REF));
  assert.match(msg, /Demo only, no real money moved\./);
  assert.match(msg, /This signature does not move funds\./);

  // Nigeria message stays in its original shape.
  const ng = app.buildBillConfirmationMessage(
    { type: "Electricity", to: "IKEDC - Ikeja Electric", amount: 5000, currency: "NGN", refLast4: "7091" },
    ADDRESS, "nonce3", "2026-12-24T12:10:00.000Z"
  );
  assert.match(ng, /Provider: IKEDC - Ikeja Electric/);
  assert.match(ng, /Number ending: 7091/);
  assert.doesNotMatch(ng, /Country:/);
});

test("pay international bill pops sign in then confirmation, receipt and history without full reference", async () => {
  const wallet = mockWallet();
  const { app, els, store } = freshApp(wallet.ethereum);
  els["intl-asset"].value = "BNB";

  await app.payInternationalBill();

  assert.deepEqual(wallet.calls, [
    "eth_requestAccounts",
    "wallet_switchEthereumChain",
    "eth_chainId", "eth_accounts",
    "eth_chainId", "eth_accounts",
    "personal_sign",
    "eth_chainId", "eth_accounts",
    "eth_chainId", "eth_accounts",
    "eth_chainId", "eth_accounts",
    "personal_sign",
    "eth_chainId", "eth_accounts"
  ]);
  assert.match(wallet.messages[0], /^ThiqaPay sign in/);
  assert.match(wallet.messages[1], /Country: Ghana/);
  assert.match(wallet.messages[1], /Pay with: BNB/);
  assert.match(wallet.messages[1], /Reference ending: 7731/);
  assert.doesNotMatch(wallet.messages[1], new RegExp(FULL_REF));
  assert.match(els["intl-bill-out"].innerHTML, /Demo international bill receipt/);
  assert.match(els["intl-bill-out"].innerHTML, /1,200 GHS/);
  assert.match(els["intl-bill-out"].innerHTML, /BNB/);
  assert.match(els["intl-bill-out"].innerHTML, /no real money moved/);
  assert.match(els["intl-bill-out"].innerHTML, /licensed partner converts crypto to local currency/);
  assert.equal(els["pay-intl-bill-btn"].disabled, false);
  assert.equal(history(store).length, 1);
  assert.equal(history(store)[0].type, "International bill");
  assert.match(history(store)[0].use, /ending 7731/);
  assert.doesNotMatch(JSON.stringify(history(store)), new RegExp(FULL_REF));
});

test("declining international confirmation creates no receipt and no history", async () => {
  const wallet = mockWallet({ rejectBill: true });
  const { app, els, store } = freshApp(wallet.ethereum);
  await app.payInternationalBill();
  assert.match(els["intl-bill-out"].textContent, /International bill not paid\. You declined the wallet confirmation/);
  assert.doesNotMatch(els["intl-bill-out"].innerHTML, /Demo international bill receipt/);
  assert.equal(history(store).length, 0);
  assert.equal(els["pay-intl-bill-btn"].disabled, false);
});

test("no wallet and invalid input create no receipt, no history, no wallet popup", async () => {
  const noWallet = freshApp(null);
  await noWallet.app.payInternationalBill();
  assert.match(noWallet.els["intl-bill-out"].textContent, /International bill not paid\. No wallet found/);
  assert.equal(history(noWallet.store).length, 0);

  const wallet = mockWallet();
  const bad = freshApp(wallet.ethereum);
  bad.els["intl-ref"].value = "";
  await bad.app.payInternationalBill();
  assert.match(bad.els["intl-bill-out"].textContent, /billing reference/);
  assert.deepEqual(wallet.calls, []);
  assert.equal(history(bad.store).length, 0);

  const badAmount = freshApp(wallet.ethereum);
  badAmount.els["intl-amount"].value = "0";
  await badAmount.app.payInternationalBill();
  assert.match(badAmount.els["intl-bill-out"].textContent, /amount above zero/);
  assert.deepEqual(wallet.calls, []);
});

test("navfix duplicate declaration audit still passes with international code", () => {
  const scripts = [...indexHtml.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  const combined = scripts[0] + "\n;\n" + appJs + "\n;\n" + scripts.slice(1).join("\n;\n");
  assert.doesNotThrow(
    () => new vm.Script(combined, { filename: "app-plus-inline.js" }),
    "combined compile must not throw a duplicate declaration SyntaxError"
  );
  const decls = (src) => new Set(
    [...src.matchAll(/^(?:const|let|var|function|class)\s+([A-Za-z_$][\w$]*)/gm)].map((m) => m[1])
  );
  const overlap = [...decls(appJs)].filter((name) => decls(scripts.join("\n")).has(name));
  assert.deepEqual(overlap, [], "duplicate top level declarations: " + overlap.join(", "));
});

test("no em or en dashes in changed files", () => {
  assert.doesNotMatch(indexHtml + appJs, /[\u2013\u2014]/);
});
