import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import vm from "node:vm";

const read = (name) => readFileSync(new URL("../" + name, import.meta.url), "utf8");
const indexHtml = read("index.html");
const appJs = read("app.js");
const merchantSrc = read("merchant-src.js");
const payHtml = read("index.html"); // customer pay mode, joined app
const customerHtml = payHtml.slice(payHtml.indexOf('id="customer-mode"'), payHtml.indexOf('id="pin-lock"'));
const paySrc = read("pay-src.js");
const coreSrc = read("thiqa-seal-core.mjs");
const sealHtml = read("seal.html");
const pkg = JSON.parse(read("package.json"));

test("merchant create, finalize and decrypt live in the main app", () => {
  // Receive panel merchant create with existing amount, currency, use, policy.
  assert.match(indexHtml, /id="panel-receive"/);
  assert.match(indexHtml, /id="amt"[^>]*oninput="updateReceivePreview\(\)"/);
  assert.match(indexHtml, /id="cur"/);
  assert.match(indexHtml, /id="use"/);
  assert.match(indexHtml, /id="mode"/);
  assert.match(indexHtml, /id="merchant-reference" readonly/);
  assert.match(indexHtml, /onclick="merchantNewReference\(\)">Generate new reference code<\/button>/);
  assert.match(indexHtml, /id="merchant-create-btn"[^>]*onclick="createSealedRequest\(\)">Create sealed request<\/button>/);
  assert.match(indexHtml, /function createSealedRequest\(\)\{[^}]*merchantCreateSealed\(\)/);
  // Merchant finalize in Receive, Request ID auto-filled.
  assert.match(indexHtml, /id="merchant-finalize"/);
  assert.match(indexHtml, /id="merchant-request"[^>]*readonly/);
  assert.match(indexHtml, /id="merchant-finalize-btn"[^>]*onclick="finalizeSealedRequest\(\)">Finalize payment<\/button>/);
  assert.match(indexHtml, /id="merchant-out"/);
  // Home decrypt stays home.
  assert.match(indexHtml, /id="decrypt-balance-btn"[^>]*onclick="decryptBalance\(\)">Decrypt my balance<\/button>/);
  assert.match(indexHtml, /function decryptBalance\(\)\{[^}]*merchantDecryptTakings\(\)/);
  assert.doesNotMatch(indexHtml, /seal\.html/);
  // Merchant bundle is an IIFE script, no global lexical declarations.
  assert.match(indexHtml, /<script src="merchant\.js" defer><\/script>/);
  assert.match(pkg.scripts["build:merchant"], /esbuild merchant-src\.js --bundle --minify --format=iife/);
  assert.ok(existsSync(new URL("../merchant.js", import.meta.url)));
  const merchantBundle = read("merchant.js");
  assert.match(merchantBundle, /merchantCreateSealed/);
  assert.match(merchantBundle, /merchantDecryptTakings/);
});

test("merchant bundle encrypts, creates on contract, reuses main sign in", () => {
  assert.match(merchantSrc, /await ensureMerchant\(\)/);
  assert.match(merchantSrc, /window\.thiqapaySignedInAccount/);
  assert.match(merchantSrc, /await window\.connectWallet\(\)/);
  assert.doesNotMatch(merchantSrc, /personal_sign/);
  assert.match(merchantSrc, /merchantSdk\.encrypt\(\{ values: \[\{ value: micro, type: "euint64" \}\], contractAddress: THIQA, userAddress: merchantAccount \}\)/);
  assert.match(merchantSrc, /thiqa\.createRequest\(enc\.encryptedValues\[0\], enc\.inputProof, cur, createdReference, mode, 3600\)/);
  assert.match(merchantSrc, /parseCreatedRequestReceipt\(receipt,/);
  assert.doesNotMatch(merchantSrc.slice(merchantSrc.indexOf("window.merchantCreateSealed"), merchantSrc.indexOf("window.merchantFinalizeSealed")), /nextRequestId/);
  assert.match(merchantSrc, /makeReference\(\)/);
  assert.match(merchantSrc, /retryPublicDecrypt\(/);
  assert.match(merchantSrc, /merchantSdk\.decryption\.decryptValues/);
  assert.match(merchantSrc, /sessionStorage\.setItem\("thiqapay-decrypted-balance"/);
  assert.doesNotMatch(merchantSrc, /localStorage\.setItem\("thiqapay-decrypted-balance"/);
});

test("customer link and QR carry Request ID, reference and amount to pay", () => {
  assert.match(merchantSrc, /url\.searchParams\.set\("mode", "customer"\);/);
  assert.match(merchantSrc, /url\.searchParams\.set\("request", String\(id\)\);/);
  assert.match(merchantSrc, /url\.searchParams\.set\("reference", String\(ref\)\);/);
  assert.match(merchantSrc, /url\.searchParams\.set\("currency", "cUSDCMock"\);/);
  assert.match(merchantSrc, /url\.searchParams\.set\("display", displayText\);/);
  assert.match(merchantSrc, /new window\.QRCode\(qrEl, \{ text: link/);
  assert.match(merchantSrc, /Anyone with the link or QR can see the amount to pay/);
  assert.match(indexHtml, /id="customer-pay-link"/);
  assert.match(indexHtml, /id="customer-pay-note"/);
  assert.match(indexHtml, /showing the amount to pay/);
  // Legacy amount-in-link demo flow is gone from the main app.
  assert.doesNotMatch(appJs, /makeRequest|loadCustomerScreen|payRequest|paymentLink/);
  assert.doesNotMatch(indexHtml, /cust-amt/);
  // Customer screen shows and prefills the amount from the link.
  assert.match(paySrc, /showAmountToPay\(parsed\.amount, parsed\.currency, parsed\.display\)/);
  assert.match(payHtml, /id="amount-to-pay-card"/);
});

test("customer pay mode is customer only, mint exact, pay, status, finalize", () => {
  assert.match(payHtml, /<h1>Customer pay<\/h1>/);
  assert.match(payHtml, /id="pay-connect-btn"[^>]*onclick="payConnect\(\)">Connect wallet<\/button>/);
  assert.doesNotMatch(payHtml, /id="reference"[^>]*readonly/);
  assert.doesNotMatch(payHtml, /id="request"[^>]*readonly/);
  assert.match(payHtml, /id="amount"[^>]*placeholder="Amount from merchant link, or merchant tells you"/);
  assert.match(payHtml, /onclick="getTestTokens\(\)">Mint and wrap exact amount<\/button>/);
  assert.match(payHtml, /onclick="paySealed\(\)">Pay sealed amount<\/button>/);
  assert.match(payHtml, /onclick="checkPayStatus\(\)">Check request status<\/button>/);
  assert.match(payHtml, /id="pay-status"/);
  assert.match(payHtml, /id="finalize-btn" onclick="finalizeSealed\(\)">Finalize payment<\/button>/);
  assert.match(payHtml, /<script src="pay\.js" defer><\/script>/);
  assert.match(pkg.scripts["build:pay"], /esbuild pay-src\.js --bundle --minify --format=iife/);
  assert.ok(existsSync(new URL("../pay.js", import.meta.url)));
  // No merchant create or decrypt in customer pay mode.
  assert.doesNotMatch(customerHtml, /Create sealed request|Decrypt my balance|decrypt-card|merchant-create|merchant-finalize/);
  assert.doesNotMatch(paySrc, /createRequest|myTakings|decryptValues|merchantCreateSealed|merchantDecryptTakings/);
  // Merchant cannot pay self, exact mint, sealed pay.
  assert.match(paySrc, /validatePayableRequest/);
  assert.match(coreSrc, /Merchant cannot pay self/);
  assert.match(paySrc, /guardNotMerchant/);
  assert.match(paySrc, /const micro = amountMicro\(\); \/\/ Exact amount only, never double\./);
  assert.match(paySrc, /confidentialTransferAndCall\(THIQA, enc\.encryptedValues\[0\], enc\.inputProof, data\)/);
  assert.match(paySrc, /session\.finalize\(rid, function \(disabled, label\)/);
  assert.match(paySrc, /session\.readRequestState\(rid\)/);
});

test("hide Connect wallet after sign in on both screens", () => {
  const mainButtons = indexHtml.match(/<button[^>]*connect-wallet-btn[^>]*>Connect wallet<\/button>/g) || [];
  assert.equal(mainButtons.length, 3); // 2 merchant scoped, 1 customer scoped
  assert.match(appJs, /btn\.style\.display = signedIn \? "none" : "";/);
  assert.match(payHtml, /class="btn-yellow connect-wallet-btn"/);
  assert.match(coreSrc, /btn\.style\.display = signedIn \? "none" : "";/);
  assert.match(coreSrc, /function updateConnectVisibility\(\)/);
  assert.match(paySrc, /session\.updateConnectVisibility\(\)/);
});

test("seal.html is a legacy redirect only", () => {
  assert.match(sealHtml, /qs\.get\("decrypt"\) === "1"[\s\S]*?location\.replace\("index\.html\?mode=merchant#home"\)/);
  assert.doesNotMatch(sealHtml, /qs\.delete\("amount"\)/);
  assert.match(sealHtml, /amount to pay, open customer pay mode in index\.html/);
  assert.match(sealHtml, /qs\.set\("mode", "customer"\)[\s\S]*?location\.replace\("index\.html\?" \+ qs\.toString\(\)\)/);
  assert.doesNotMatch(sealHtml, /Create sealed request|Mint and wrap|Decrypt my balance|seal\.js/);
  // Old seal source and bundle stay in the repo for history.
  assert.ok(existsSync(new URL("../seal-src.js", import.meta.url)));
  assert.ok(existsSync(new URL("../seal.js", import.meta.url)));
  assert.match(pkg.scripts["build:seal"], /esbuild seal-src\.js/);
});

test("navfix audit still passes with merchant bundle as separate IIFE script", () => {
  const inline = [...indexHtml.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  const combined = inline[0] + "\n;\n" + appJs + "\n;\n" + inline.slice(1).join("\n;\n");
  assert.doesNotThrow(() => new vm.Script(combined, { filename: "app-plus-inline.js" }));
  // merchant.js and pay.js are IIFE bundles, they declare no globals.
  for (const bundle of ["merchant.js", "pay.js"]) {
    const src = read(bundle);
    assert.match(src, /^\(\(\)=>\{|"use strict";\(\(\)=>\{/, bundle + " IIFE");
  }
});

test("markers bumped and no em or en dashes in changed files", () => {
  assert.match(indexHtml, /exact-amount-merchant-main-customer-pay-darklog-customer-qr-scan-amount-shown-horizontal-joined-one-app-paste-first-customer-fixall-link-encoding-2026-12-24/);
  assert.match(payHtml, /exact-amount-merchant-main-customer-pay-darklog-customer-qr-scan-amount-shown-horizontal-joined-one-app-paste-first-customer-fixall-link-encoding-2026-12-24/);
  assert.match(sealHtml, /amount-shown-horizontal-joined-one-app-paste-first-customer-fixall-link-encoding-2026-12-24/);
  for (const src of [indexHtml, appJs, merchantSrc, payHtml, paySrc, coreSrc, sealHtml]) {
    assert.doesNotMatch(src, /[—–]/);
  }
});
