import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const indexHtml = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const sealHtml = readFileSync(new URL("../seal.html", import.meta.url), "utf8");
const appJs = readFileSync(new URL("../app.js", import.meta.url), "utf8");
const sealSrc = readFileSync(new URL("../seal-src.js", import.meta.url), "utf8");

const ADDRESS = "0x7E2aCC50d0eE6Ee27A26F7Ec8bEAf9072b853351";
const OTHER = "0xd91B80749D7dE3225cB5e916694CC6E8C2066221";
const SIG = "0x" + "ab".repeat(65);

function fakeEl() {
  return {
    textContent: "",
    style: {},
    attrs: {},
    setAttribute(k, v) { this.attrs[k] = v; }
  };
}

test("every Connect wallet button is tagged for hiding, exact text kept", () => {
  const mainButtons = indexHtml.match(/<button[^>]*connect-wallet-btn[^>]*>Connect wallet<\/button>/g) || [];
  assert.equal(mainButtons.length, 3);
  assert.match(indexHtml, /id="wallet-actions" style="display:none"/);
  assert.match(indexHtml, /onclick="switchWallet\(\)">Switch wallet<\/button>/);
  assert.match(indexHtml, /onclick="disconnectWallet\(\)">Disconnect<\/button>/);
  assert.match(sealHtml, /class="btn-yellow connect-wallet-btn" id="seal-connect-btn" onclick="sealConnect\(\)">Connect wallet<\/button>/);
  assert.match(sealHtml, /id="wallet-actions" style="display:none"/);
  assert.match(sealHtml, /onclick="sealSwitchWallet\(\)">Switch wallet<\/button>/);
  assert.match(sealHtml, /onclick="sealDisconnectWallet\(\)">Disconnect<\/button>/);
  assert.match(indexHtml, /international-bills-connected-hide-connect-2026-12-24/);
  assert.match(sealHtml, /receive-decrypt-connected-hide-connect-exact-amount-2026-12-24/);
});

test("hide logic is signed-in only in main and seal, returns on exit paths", () => {
  assert.match(appJs, /function updateConnectWalletVisibility\(\)/);
  assert.match(appJs, /const signedIn = isSignedIn\(\);/);
  assert.match(appJs, /btn\.style\.display = signedIn \? "none" : "";/);
  assert.match(appJs, /function disconnectWallet\(\)/);
  assert.match(appJs, /async function switchWallet\(\)/);
  assert.match(appJs, /wallet_requestPermissions/);
  assert.match(appJs, /"accountsChanged"/);
  assert.match(appJs, /"chainChanged"/);
  assert.match(appJs, /Wrong network\. Tap Connect wallet/);
  // Auto detect on load only prompts sign in, it never hides the button.
  const auto = indexHtml.slice(indexHtml.indexOf("eth_accounts"));
  assert.match(auto.slice(0, 400), /Tap Connect wallet to sign in/);
  assert.doesNotMatch(auto.slice(0, 400), /connect-wallet-btn|updateConnectWalletVisibility/);

  assert.match(sealSrc, /function updateSealConnectVisibility\(\)/);
  assert.match(sealSrc, /const signedIn = isSealSignedIn\(\);/);
  assert.match(sealSrc, /window\.sealDisconnectWallet/);
  assert.match(sealSrc, /window\.sealSwitchWallet/);
  assert.match(sealSrc, /"accountsChanged"/);
  assert.match(sealSrc, /"chainChanged"/);
  assert.match(sealSrc, /Wrong network\. Tap Connect wallet/);
  assert.match(sealSrc, /Connected " \+ account \+ " on BNB testnet\. Signed in\.";\s*\n\s*updateSealConnectVisibility\(\);/);
});

test("main app hides all Connect buttons after sign in, shows again on disconnect, account and chain change, rejection", async () => {
  const buttons = [fakeEl(), fakeEl(), fakeEl()];
  const wallet = fakeEl(); wallet.textContent = "Not connected";
  const actions = fakeEl(); actions.style.display = "none";
  const handlers = {};
  let rejectSign = false;
  globalThis.document = {
    getElementById(id) { return id === "wallet" ? wallet : id === "wallet-actions" ? actions : null; },
    querySelectorAll(sel) { return sel === ".connect-wallet-btn" ? buttons : []; },
    addEventListener() {}
  };
  globalThis.window = {
    ethereum: {
      on(event, fn) { handlers[event] = fn; },
      async request({ method }) {
        if (method === "eth_requestAccounts" || method === "eth_accounts") return [ADDRESS];
        if (method === "wallet_switchEthereumChain") return null;
        if (method === "personal_sign") {
          if (rejectSign) { const e = new Error("declined"); e.code = 4001; throw e; }
          return SIG;
        }
        throw new Error("unexpected " + method);
      }
    }
  };
  globalThis.alert = () => {};
  const require = createRequire(import.meta.url);
  delete require.cache[require.resolve("../app.js")];
  const app = require("../app.js");
  const shown = () => buttons.every((b) => !b.style.display);
  const hidden = () => buttons.every((b) => b.style.display === "none" && b.attrs["aria-hidden"] === "true");

  assert.equal(shown(), true);
  await app.connectWallet();
  assert.equal(app.isSignedIn(), true);
  assert.equal(hidden(), true);
  assert.equal(actions.style.display, "flex");
  assert.match(wallet.textContent, /Connected: 0x7E2a\.\.\.3351 on BNB testnet\. Signed in\./);

  app.disconnectWallet();
  assert.equal(shown(), true);
  assert.equal(actions.style.display, "none");
  assert.equal(wallet.textContent, "Not connected");

  await app.connectWallet();
  assert.equal(hidden(), true);
  handlers.accountsChanged([OTHER]);
  assert.equal(shown(), true);
  assert.match(wallet.textContent, /Wallet account changed\. Tap Connect wallet/);

  await app.connectWallet();
  assert.equal(hidden(), true);
  handlers.chainChanged("0x1");
  assert.equal(shown(), true);
  assert.match(wallet.textContent, /Wrong network\. Tap Connect wallet/);

  rejectSign = true;
  await app.connectWallet();
  assert.equal(app.isSignedIn(), false);
  assert.equal(shown(), true);
  assert.match(wallet.textContent, /Not signed in\. You declined/);

  delete globalThis.document;
  delete globalThis.window;
  delete globalThis.alert;
});
