import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const indexHtml = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const appJs = readFileSync(new URL("../app.js", import.meta.url), "utf8");
const ADDRESS = "0x7E2aCC50d0eE6Ee27A26F7Ec8bEAf9072b853351";
const FULL_REF = "0238111567091";
const VALID_SIG = "0x" + "ab".repeat(65);

function decodeHex(hex) {
  return Buffer.from(String(hex).slice(2), "hex").toString("utf8");
}

function freshApp(ethereum) {
  const els = {};
  const defaults = {
    billtype: "Electricity",
    billto: "IKEDC - Ikeja Electric",
    "billto-other": "",
    billref: FULL_REF,
    billamt: "5000",
    billcur: "NGN"
  };
  for (const id of [...Object.keys(defaults), "billout", "wallet", "history", "pay-bill-btn"]) {
    els[id] = {
      value: defaults[id] || "",
      textContent: "",
      innerHTML: "",
      disabled: false,
      style: {}
    };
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
        if (options.rejectSignIn && message.startsWith("ThiqaPay sign in")) {
          const e = new Error("User rejected"); e.code = 4001; throw e;
        }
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

test("bill confirmation message has provider, amount, last 4 only, safety lines", () => {
  const { app } = freshApp(null);
  const msg = app.buildBillConfirmationMessage(
    { type: "Electricity", to: "IKEDC - Ikeja Electric", amount: 5000, currency: "NGN", refLast4: "7091" },
    ADDRESS, "nonce1", "2026-12-24T10:19:00.000Z"
  );
  assert.match(msg, /^ThiqaPay bill confirmation/);
  assert.match(msg, /Provider: IKEDC - Ikeja Electric/);
  assert.match(msg, /Amount: 5,000 NGN/);
  assert.match(msg, /Number ending: 7091/);
  assert.doesNotMatch(msg, new RegExp(FULL_REF));
  assert.match(msg, /Demo only, no real money moved\./);
  assert.match(msg, /This signature does not move funds\./);
});

test("pay bill when not signed in pops connect, chain switch, sign in, then bill confirmation", async () => {
  const wallet = mockWallet();
  const { app, els, store } = freshApp(wallet.ethereum);

  await app.payBill();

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
  assert.match(wallet.messages[1], /^ThiqaPay bill confirmation/);
  assert.match(wallet.messages[1], /Number ending: 7091/);
  assert.doesNotMatch(wallet.messages[1], new RegExp(FULL_REF));
  assert.match(els.billout.innerHTML, /Demo bill receipt/);
  assert.match(els.billout.innerHTML, /Wallet confirmed/);
  assert.equal(els["pay-bill-btn"].disabled, false);
  assert.equal(history(store).length, 1);
  assert.match(history(store)[0].use, /ending 7091/);
  assert.doesNotMatch(JSON.stringify(history(store)), new RegExp(FULL_REF));

  // Already signed in this session: each pay still pops a bill
  // confirmation signature, with no fresh sign in popup.
  wallet.calls.length = 0;
  wallet.messages.length = 0;
  await app.payBill();
  assert.deepEqual(wallet.calls, [
    "eth_chainId", "eth_accounts",
    "eth_chainId", "eth_accounts",
    "personal_sign",
    "eth_chainId", "eth_accounts"
  ]);
  assert.equal(wallet.messages.length, 1);
  assert.match(wallet.messages[0], /^ThiqaPay bill confirmation/);
  assert.match(els.billout.innerHTML, /Demo bill receipt/);
  assert.equal(history(store).length, 2);
});

test("declining bill confirmation creates no receipt and no history", async () => {
  const wallet = mockWallet({ rejectBill: true });
  const { app, els, store } = freshApp(wallet.ethereum);
  await app.payBill();
  assert.match(els.billout.textContent, /Bill not paid\. You declined the wallet confirmation/);
  assert.doesNotMatch(els.billout.innerHTML, /Demo bill receipt/);
  assert.equal(history(store).length, 0);
  assert.equal(els["pay-bill-btn"].disabled, false);
});

test("declining sign in on pay bill creates no receipt and no history", async () => {
  const wallet = mockWallet({ rejectSignIn: true });
  const { app, els, store } = freshApp(wallet.ethereum);
  await app.payBill();
  assert.deepEqual(wallet.calls, [
    "eth_requestAccounts",
    "wallet_switchEthereumChain",
    "eth_chainId", "eth_accounts",
    "eth_chainId", "eth_accounts",
    "personal_sign"
  ]);
  assert.match(els.billout.textContent, /Bill not paid\. Wallet sign in did not finish/);
  assert.doesNotMatch(els.billout.innerHTML, /Demo bill receipt/);
  assert.equal(history(store).length, 0);
});

test("no wallet on pay bill gives clear message and no receipt", async () => {
  const { app, els, store } = freshApp(null);
  await app.payBill();
  assert.match(els.billout.textContent, /Bill not paid\. No wallet found/);
  assert.match(els.billout.textContent, /No demo receipt was created/);
  assert.doesNotMatch(els.billout.innerHTML, /Demo bill receipt/);
  assert.equal(history(store).length, 0);
});

test("preserved app markers and no long dashes in changed files", () => {
  assert.match(indexHtml, /id="pay-bill-btn"[^>]*onclick="payBill\(\)">Pay bill, amount sealed<\/button>/);
  assert.match(indexHtml, /Tap Pay bill and your wallet will pop up to confirm/);
  assert.match(indexHtml, /pay-bill-wallet-popup-default-laser-server-laser-timeout-retry-receive-decrypt-navfix-international-bills-connected-hide-connect-exact-amount-merchant-main-customer-pay-darklog-customer-qr-scan-amount-shown-horizontal-joined-one-app-paste-first-customer-fixall-link-encoding-2026-12-24/);
  assert.match(indexHtml, />Connect wallet<\/button>/);
  assert.match(indexHtml, /Assistant server URL, custom override optional/);
  assert.match(indexHtml, /thiqapay-assistant-server/);
  assert.match(indexHtml, /family=Inter/);
  assert.match(indexHtml, /thiqapay-theme/);
  assert.match(indexHtml, /id="balance-value">0\.00</);
  assert.match(appJs, /Laser Blue server prepared this/);
  assert.match(appJs, /on-device demo parser prepared this/);
  assert.doesNotMatch(appJs, /FORTYTWO_API_KEY/);
  assert.doesNotMatch(indexHtml + appJs, /[\u2013\u2014]/);
});
