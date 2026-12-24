import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import vm from "node:vm";

const read = (name) => readFileSync(new URL("../" + name, import.meta.url), "utf8");
const indexHtml = read("index.html");
const appJs = read("app.js");
const merchantSrc = read("merchant-src.js");
const payHtml = read("pay.html");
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
  assert.match(merchantSrc, /sdk\.encrypt\(\{ values: \[\{ value: micro, type: "euint64" \}\], contractAddress: THIQA, userAddress: account \}\)/);
  assert.match(merchantSrc, /thiqa\.createRequest\(enc\.encryptedValues\[0\], enc\.inputProof, cur, reference, mode, 3600\)/);
  assert.match(merchantSrc, /thiqa\.nextRequestId\(\)/);
  assert.match(merchantSrc, /makeReference\(\)/);
  assert.match(merchantSrc, /retryPublicDecrypt\(/);
  assert.match(merchantSrc, /sdk\.decryption\.decryptValues/);
  assert.match(merchantSrc, /sessionStorage\.setItem\("thiqapay-decrypted-balance"/);
  assert.doesNotMatch(merchantSrc, /localStorage\.setItem\("thiqapay-decrypted-balance"/);
});

test("customer link and QR carry Request ID and reference, never amount", () => {
  assert.match(merchantSrc, /"pay\.html\?request=" \+ encodeURIComponent\(id\) \+ "&reference=" \+ encodeURIComponent\(ref\)/);
  assert.doesNotMatch(merchantSrc, /pay\.html\?[^"]*amount/);
  assert.match(merchantSrc, /new window\.QRCode\(qrEl, \{ text: link/);
  assert.match(merchantSrc, /The link and QR carry no amount/);
  assert.match(indexHtml, /id="customer-pay-link"/);
  assert.match(indexHtml, /id="customer-pay-note"/);
  assert.match(indexHtml, /No amount inside it/);
  // Legacy amount-in-link demo flow is gone from the main app.
  assert.doesNotMatch(appJs, /makeRequest|loadCustomerScreen|payRequest|paymentLink/);
  assert.doesNotMatch(indexHtml, /id="customer"|cust-amt|cust-out/);
  // Customer screen never reads an amount from the link.
  assert.doesNotMatch(paySrc, /qs\.get\("amount"\)/);
  assert.match(paySrc, /amount is never read from the link/);
});

test("customer pay screen is customer only, mint exact, pay, status, finalize", () => {
  assert.match(payHtml, /<h1>Customer pay<\/h1>/);
  assert.match(payHtml, /id="pay-connect-btn"[^>]*onclick="payConnect\(\)">Connect wallet<\/button>/);
  assert.match(payHtml, /id="reference" readonly/);
  assert.match(payHtml, /id="request" readonly/);
  assert.match(payHtml, /id="amount"[^>]*placeholder="Merchant tells you this amount"/);
  assert.match(payHtml, /onclick="getTestTokens\(\)">Mint and wrap exact amount<\/button>/);
  assert.match(payHtml, /onclick="paySealed\(\)">Pay sealed amount<\/button>/);
  assert.match(payHtml, /onclick="checkPayStatus\(\)">Check request status<\/button>/);
  assert.match(payHtml, /id="pay-status"/);
  assert.match(payHtml, /id="finalize-btn" onclick="finalizeSealed\(\)">Finalize payment<\/button>/);
  assert.match(payHtml, /<script src="pay\.js"><\/script>/);
  assert.match(pkg.scripts["build:pay"], /esbuild pay-src\.js --bundle --minify --format=iife/);
  assert.ok(existsSync(new URL("../pay.js", import.meta.url)));
  // No merchant create or decrypt on the customer screen.
  assert.doesNotMatch(payHtml, /Create sealed request|Decrypt my balance|decrypt-card|merchant-create|merchant-finalize/);
  assert.doesNotMatch(paySrc, /createRequest|myTakings|decryptValues|merchantCreateSealed|merchantDecryptTakings/);
  // Merchant cannot pay self, exact mint, sealed pay.
  assert.match(paySrc, /Merchant cannot pay self/);
  assert.match(paySrc, /guardNotMerchant/);
  assert.match(paySrc, /const micro = amountMicro\(\); \/\/ Exact amount only, never double\./);
  assert.match(paySrc, /confidentialTransferAndCall\(THIQA, enc\.encryptedValues\[0\], enc\.inputProof, data\)/);
  assert.match(paySrc, /session\.finalize\(rid, setFinalizeButton\)/);
  assert.match(paySrc, /session\.readRequest\(requestId\)/);
});

test("hide Connect wallet after sign in on both screens", () => {
  const mainButtons = indexHtml.match(/<button[^>]*connect-wallet-btn[^>]*>Connect wallet<\/button>/g) || [];
  assert.equal(mainButtons.length, 2);
  assert.match(appJs, /btn\.style\.display = signedIn \? "none" : "";/);
  assert.match(payHtml, /class="btn-yellow connect-wallet-btn"/);
  assert.match(coreSrc, /btn\.style\.display = signedIn \? "none" : "";/);
  assert.match(coreSrc, /function updateConnectVisibility\(\)/);
  assert.match(paySrc, /session\.updateConnectVisibility\(\)/);
});

test("seal.html is a legacy redirect only", () => {
  assert.match(sealHtml, /qs\.get\("decrypt"\) === "1"[\s\S]*?location\.replace\("index\.html#home"\)/);
  assert.match(sealHtml, /qs\.delete\("amount"\)/);
  assert.match(sealHtml, /location\.replace\("pay\.html"/);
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
  assert.match(indexHtml, /exact-amount-merchant-main-customer-pay-darklog-2026-12-24/);
  assert.match(payHtml, /exact-amount-merchant-main-customer-pay-darklog-customer-qr-scan-2026-12-24/);
  assert.match(sealHtml, /exact-amount-merchant-main-customer-pay-darklog-2026-12-24/);
  for (const src of [indexHtml, appJs, merchantSrc, payHtml, paySrc, coreSrc, sealHtml]) {
    assert.doesNotMatch(src, /[—–]/);
  }
});
