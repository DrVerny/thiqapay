import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parsePayLink } from "../pay-link.mjs";

const read = (name) => readFileSync(new URL("../" + name, import.meta.url), "utf8");
const payHtml = read("index.html"); // customer pay mode, joined app
const customerHtml = payHtml.slice(payHtml.indexOf('id="customer-mode"'), payHtml.indexOf('id="pin-lock"'));
const paySrc = read("pay-src.js");
const payLinkSrc = read("pay-link.mjs");

test("parsePayLink accepts full link, relative link, query and plain id", () => {
  assert.deepEqual(
    parsePayLink("https://drverny.github.io/thiqapay/pay.html?request=6&reference=THQ-N8GN7R"),
    { requestId: "6", reference: "THQ-N8GN7R", amount: "", currency: "cUSDCMock", display: "", hadAmount: false }
  );
  assert.deepEqual(
    parsePayLink("pay.html?request=7&reference=THQ-ABC123"),
    { requestId: "7", reference: "THQ-ABC123", amount: "", currency: "cUSDCMock", display: "", hadAmount: false }
  );
  assert.deepEqual(
    parsePayLink("?request=8"),
    { requestId: "8", reference: "", amount: "", currency: "cUSDCMock", display: "", hadAmount: false }
  );
  assert.deepEqual(
    parsePayLink("  9  "),
    { requestId: "9", reference: "", amount: "", currency: "cUSDCMock", display: "", hadAmount: false }
  );
});

test("parsePayLink returns the amount to pay from the link", () => {
  const parsed = parsePayLink("https://drverny.github.io/thiqapay/pay.html?request=6&reference=THQ-N8GN7R&amount=3.225806&currency=cUSDCMock&display=5000%20NGN");
  assert.equal(parsed.requestId, "6");
  assert.equal(parsed.amount, "3.225806");
  assert.equal(parsed.currency, "cUSDCMock");
  assert.equal(parsed.display, "5000 NGN");
  assert.equal(parsed.hadAmount, true);
});

test("parsePayLink rejects missing or non numeric Request ID", () => {
  assert.throws(() => parsePayLink(""), /Paste the merchant pay link/);
  assert.throws(() => parsePayLink("https://drverny.github.io/thiqapay/pay.html"), /no valid Request ID/);
  assert.throws(() => parsePayLink("pay.html?request=abc&reference=THQ-ABC123"), /no valid Request ID/);
  assert.throws(() => parsePayLink("hello merchant"), /does not look like a ThiqaPay pay link/);
  // A junk reference is dropped, the Request ID still loads.
  assert.deepEqual(
    parsePayLink("pay.html?request=6&reference=%3Cscript%3E"),
    { requestId: "6", reference: "", amount: "", currency: "cUSDCMock", display: "", hadAmount: false }
  );
});

test("customer pay screen has scan and paste controls, customer only", () => {
  assert.match(payHtml, /id="scan-qr-btn"[^>]*onclick="scanMerchantQr\(\)">Scan merchant QR<\/button>/);
  assert.match(payHtml, /id="scan-box"/);
  assert.match(payHtml, /<video id="scan-video" playsinline muted/);
  assert.match(payHtml, /id="scan-stop-btn"[^>]*onclick="stopQrScan\(\)">Stop camera<\/button>/);
  assert.match(payHtml, /id="scan-status"[^>]*aria-live="polite"/);
  assert.match(payHtml, /Camera video stays on this phone, it is never uploaded/);
  assert.match(payHtml, /id="paste-link"[^>]*placeholder="Paste merchant pay link here"/);
  assert.match(payHtml, /id="use-link-btn"[^>]*onclick="usePastedLink\(\)">Use this link<\/button>/);
  // Customer pay mode only: no merchant create or decrypt controls there.
  assert.doesNotMatch(customerHtml, /Create sealed request|Decrypt my balance|merchant-create/);
  assert.match(payHtml, /id="pay-connect-btn"[^>]*>Connect wallet<\/button>/);
  assert.match(payHtml, /Mint and wrap exact amount/);
});

test("scanner uses rear camera BarcodeDetector, stops tracks, paste fallback", () => {
  assert.match(paySrc, /navigator\.mediaDevices\.getUserMedia\(\{\s*video: \{ facingMode: \{ ideal: "environment" \} \},\s*audio: false\s*\}\)/);
  assert.match(paySrc, /new window\.BarcodeDetector\(\{ formats: \["qr_code"\] \}\)/);
  assert.match(paySrc, /detector\.detect\(video\)/);
  assert.match(paySrc, /applyPayLink\(raw, "Merchant QR", true\)/);
  assert.match(paySrc, /scanStream\.getTracks\(\)\.forEach\(\(track\) => track\.stop\(\)\)/);
  assert.match(paySrc, /video\.srcObject = null/);
  assert.match(paySrc, /window\.addEventListener\("pagehide"/);
  assert.match(paySrc, /never uploaded/);
  assert.doesNotMatch(paySrc, /fetch\(|XMLHttpRequest|sendBeacon/);
  // Honest fallback when scanning is unavailable or denied.
  assert.match(paySrc, /This browser cannot scan QR codes here\. Paste the merchant pay link in the box at the top instead/);
  assert.match(paySrc, /Camera permission was denied\. Allow camera access to scan, or paste the merchant pay link in the box at the top instead\./);
  assert.match(paySrc, /That QR code is not a ThiqaPay pay link/);
});

test("paste and scan fill fields, keep amount in address bar, check status", () => {
  assert.match(paySrc, /import \{ parsePayLink \} from "\.\/pay-link\.mjs";/);
  assert.match(paySrc, /window\.usePastedLink = \(\) => \{/);
  assert.match(paySrc, /applyPayLink\(input\.value, "Pasted link", true\)/);
  assert.match(paySrc, /document\.getElementById\("request"\)\.value = requestId;/);
  assert.match(paySrc, /document\.getElementById\("reference"\)\.value = reference;/);
  assert.match(paySrc, /history\.replaceState\(null, "", clean\)/);
  assert.match(paySrc, /cleanParams\.set\("amount", parsed\.amount\);/);
  assert.match(paySrc, /Amount to pay:/);
  assert.match(paySrc, /applyPayLink\(location\.href, "Merchant link"\)/);
  assert.match(paySrc, /event\.key === "Enter"/);
});

test("scan box readable in dark mode and marker bumped", () => {
  assert.match(payHtml, /\.scanbox\{[^}]*background:var\(--soft\);color:var\(--ink\)/);
  assert.match(payHtml, /html\[data-theme="dark"\] \.scanbox\{background:#12181f;color:#eef4fa/);
  assert.match(payHtml, /html\[data-theme="dark"\] #scan-status\{color:#a9bccb\}/);
  assert.match(payHtml, /html\[data-theme="dark"\] #cust-out p\{background:#12181f;color:#eef4fa/);
  assert.match(payHtml, /merchant-main-customer-pay-darklog-customer-qr-scan-amount-shown-horizontal-joined-one-app-paste-first-customer-fixall-link-encoding-2026-12-24/);
  for (const src of [payHtml, paySrc, payLinkSrc]) {
    assert.doesNotMatch(src, /[\u2013\u2014]/);
  }
});
