import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { assistantParse, parseBillText, validateBill } from "../server/bills-server.mjs";

const require = createRequire(import.meta.url);

function laserReply(content) {
  return {
    ok: true,
    status: 200,
    json: async () => ({ choices: [{ message: { content } }] })
  };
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
    options: [],
    attrs: {},
    classList: {
      toggle: (name, force) => { if (force) classes.add(name); else classes.delete(name); },
      contains: (name) => classes.has(name)
    },
    setAttribute(name, val) { this.attrs[name] = val; }
  };
}

function freshApp() {
  const defaults = {
    "intl-country": "Ghana",
    "intl-category": "Electricity",
    "intl-biller-search": "",
    "intl-biller": "National electricity utility (demo example)",
    "intl-biller-other": "",
    "intl-ref": "",
    "intl-amount": "100",
    "intl-asset": "USDT",
    billtype: "Electricity",
    billto: "IKEDC - Ikeja Electric",
    "billto-other": "",
    billref: "",
    billamt: "5000",
    billcur: "NGN",
    aiask: "international bills",
    aiout: ""
  };
  const els = {};
  for (const id of [
    ...Object.keys(defaults),
    "intl-estimate", "intl-currency-label", "intl-bill-out", "pay-intl-bill-btn",
    "bills-nigeria", "bills-international", "bills-region-nigeria", "bills-region-international",
    "billout", "wallet", "history", "pay-bill-btn", "school-kind", "assistant-prepare-btn"
  ]) els[id] = mockElement(defaults[id] || "");
  const store = new Map();
  const navigated = [];
  globalThis.window = {};
  globalThis.document = {
    getElementById: (id) => els[id] || null,
    addEventListener: () => {}
  };
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k)
  };
  globalThis.go = (panel) => navigated.push(panel);
  globalThis.updateProviders = () => {};
  delete require.cache[require.resolve("../app.js")];
  const app = require("../app.js");
  return { app, els, navigated };
}

test("bare international bills opens international, not Nigeria electricity", () => {
  const { app, els, navigated } = freshApp();
  const bill = app.parseAssistantLocal("international bills");
  assert.equal(bill.region, "international");
  assert.equal(bill.category, "Other");
  assert.equal(bill.country, "");
  assert.equal(bill.amount, null);

  app.applyAssistantBill(bill, "Laser Blue server prepared this.");
  assert.equal(els["bills-international"].style.display, "block");
  assert.equal(els["bills-nigeria"].style.display, "none");
  assert.match(els["intl-bill-out"].innerHTML, /Opened <b>International bills<\/b>/);
  assert.match(els["intl-bill-out"].innerHTML, /Choose or enter country, biller, billing reference, amount/);
  assert.deepEqual(navigated, ["bills"]);
});

test("detailed international request fills country category amount reference asset", () => {
  const { app, els } = freshApp();
  const bill = app.parseAssistantLocal(
    "Pay 1200 GHS Ghana electricity reference GH-8841207731 pay with BNB"
  );
  assert.equal(bill.region, "international");
  assert.equal(bill.country, "Ghana");
  assert.equal(bill.currency, "GHS");
  assert.equal(bill.category, "Electricity");
  assert.equal(bill.amount, 1200);
  assert.equal(bill.reference, "GH-8841207731");
  assert.equal(bill.asset, "BNB");

  app.applyAssistantBill(bill, "Laser Blue server prepared this.");
  assert.equal(els["intl-country"].value, "Ghana");
  assert.equal(els["intl-category"].value, "Electricity");
  assert.equal(els["intl-amount"].value, 1200);
  assert.equal(els["intl-ref"].value, "GH-8841207731");
  assert.equal(els["intl-asset"].value, "BNB");
  assert.equal(els["bills-international"].style.display, "block");
});

test("server local fallback keeps bare international request international", () => {
  const bill = parseBillText("international bills");
  assert.equal(bill.region, "international");
  assert.equal(bill.category, "Other");
  assert.equal(bill.country, "");
  assert.equal(bill.amount, null);
});

test("Laser Blue international JSON is validated and preserved", async () => {
  let sent = null;
  const fetchImpl = async (url, options) => {
    sent = JSON.parse(options.body);
    return laserReply(JSON.stringify({
      region: "international",
      billType: "Electricity",
      provider: "ECG",
      amountNGN: null,
      amount: 1200,
      number: "GH-8841207731",
      reference: "GH-8841207731",
      schoolKind: "",
      schoolName: "",
      country: "Ghana",
      category: "Electricity",
      biller: "ECG",
      asset: "BNB"
    }));
  };
  const result = await assistantParse(
    "Pay 1200 GHS Ghana electricity biller ECG reference GH-8841207731 pay with BNB",
    { env: { FORTYTWO_API_KEY: "test-server-key" }, fetchImpl }
  );
  assert.match(sent.messages[0].content, /bare request like international bills is region international/);
  assert.equal(result.source, "laser-blue-server");
  assert.equal(result.bill.region, "international");
  assert.equal(result.bill.country, "Ghana");
  assert.equal(result.bill.currency, "GHS");
  assert.equal(result.bill.category, "Electricity");
  assert.equal(result.bill.biller, "ECG");
  assert.equal(result.bill.amount, 1200);
  assert.equal(result.bill.asset, "BNB");
});

test("invalid international country or asset is rejected", () => {
  assert.equal(validateBill({
    region: "international", country: "Atlantis", category: "Electricity",
    biller: "Power", amount: 100, reference: "ABC123456", asset: "USDT"
  }), null);
  assert.equal(validateBill({
    region: "international", country: "Ghana", category: "Electricity",
    biller: "Power", amount: 100, reference: "ABC123456", asset: "DOGE"
  }), null);
});

test("Nigeria assistant request still opens Nigeria bills", () => {
  const { app, els, navigated } = freshApp();
  const bill = app.parseAssistantLocal("Pay 5000 IKEDC electricity meter 1234567890");
  assert.equal(bill.region, "nigeria");
  app.applyAssistantBill(bill, "Laser Blue server prepared this.");
  assert.equal(els["bills-nigeria"].style.display, "block");
  assert.equal(els["bills-international"].style.display, "none");
  assert.match(els["billout"].innerHTML, /Opened <b>Nigeria bills<\/b>/);
  assert.deepEqual(navigated, ["bills"]);
});
