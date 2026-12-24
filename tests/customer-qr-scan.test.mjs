import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parsePayLink } from "../pay-link.mjs";

const read = (name) => readFileSync(new URL("../" + name, import.meta.url), "utf8");
const payHtml = read("pay.html");
const paySrc = read("pay-src.js");
const payLinkSrc = read("pay-link.mjs");

test("parsePayLink accepts full link, relative link, query and plain id", () => {
  assert.deepEqual(
    parsePayLink("https://drverny.github.io/thiqapay/pay.html?request=6&reference=THQ-N8GN7R"),
    { requestId: "6", reference: "THQ-N8GN7R", hadAmount: false }
  );
  assert.deepEqual(
    parsePayLink("pay.html?request=7&reference=THQ-ABC123"),
    { requestId: "7", reference: "THQ-ABC123", hadAmount: false }
  );
  assert.deepEqual(
    parsePayLink("?request=8"),
    { requestId: "8", reference: "", hadAmount: false }
  );
  assert.deepEqual(
    parsePayLink("  9  "),
    { requestId: "9", reference: "", hadAmount: false }
  );
});

test("parsePayLink never returns an amount from the link", () => {
  const parsed = parsePayLink("https://drverny.github.io/thiqapay/pay.html?request=6&reference=THQ-N8GN7R&amount=3.225806");
  assert.equal(parsed.requestId, "6");
  assert.equal(parsed.hadAmount, true);
  assert.equal("amount" in parsed, false);
  assert.doesNotMatch(payLinkSrc, /amount\s*:/);
  assert.doesNotMatch(paySrc, /qs\.get\("amount"\)/);
});

test("parsePayLink rejects missing or non numeric Request ID", () => {
  assert.throws(() => parsePayLink(""), /Paste the merchant pay link/);
  assert.throws(() => parsePayLink("https://drverny.github.io/thiqapay/pay.html"), /no valid Request ID/);
  assert.throws(() => parsePayLink("pay.html?request=abc&reference=THQ-ABC123"), /no valid Request ID/);
  assert.throws(() => parsePayLink("hello merchant"), /does not look like a ThiqaPay pay link/);
  // A junk reference is dropped, the Request ID still loads.
  assert.deepEqual(
    parsePayLink("pay.html?request=6&reference=%3Cscript%3E"),
    { requestId: "6", reference: "", hadAmount: false }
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
  // Still customer only: no merchant create or decrypt controls.
  assert.doesNotMatch(payHtml, /Create sealed request|Decrypt my balance|merchant-create/);
  assert.match(payHtml, /id="pay-connect-btn"[^>]*>Connect wallet<\/button>/);
  assert.match(payHtml, /Mint and wrap exact amount/);
});

test("scanner uses rear camera BarcodeDetector, stops tracks, paste fallback", () => {
  assert.match(paySrc, /navigator\.mediaDevices\.getUserMedia\(\{\s*video: \{ facingMode: \{ ideal: "environment" \} \},\s*audio: false\s*\}\)/);
  assert.match(paySrc, /new window\.BarcodeDetector\(\{ formats: \["qr_code"\] \}\)/);
  assert.match(paySrc, /detector\.detect\(video\)/);
  assert.match(paySrc, /applyPayLink\(raw, "Merchant QR"\)/);
  assert.match(paySrc, /scanStream\.getTracks\(\)\.forEach\(\(track\) => track\.stop\(\)\)/);
  assert.match(paySrc, /video\.srcObject = null/);
  assert.match(paySrc, /window\.addEventListener\("pagehide"/);
  assert.match(paySrc, /never uploaded/);
  assert.doesNotMatch(paySrc, /fetch\(|XMLHttpRequest|sendBeacon/);
  // Honest fallback when scanning is unavailable or denied.
  assert.match(paySrc, /This browser cannot scan QR codes here\. Paste the merchant pay link below instead/);
  assert.match(paySrc, /Camera permission was denied\. Allow camera access to scan, or paste the merchant pay link below instead\./);
  assert.match(paySrc, /That QR code is not a ThiqaPay pay link/);
});

test("paste and scan fill fields, clean the address bar, check status", () => {
  assert.match(paySrc, /import \{ parsePayLink \} from "\.\/pay-link\.mjs";/);
  assert.match(paySrc, /window\.usePastedLink = \(\) => \{/);
  assert.match(paySrc, /applyPayLink\(input\.value, "Pasted link"\)/);
  assert.match(paySrc, /document\.getElementById\("request"\)\.value = requestId;/);
  assert.match(paySrc, /document\.getElementById\("reference"\)\.value = reference;/);
  assert.match(paySrc, /history\.replaceState\(null, "", clean\)/);
  assert.doesNotMatch(paySrc, /clean = [^;]*amount/);
  assert.match(paySrc, /The link carried an amount, it was ignored/);
  assert.match(paySrc, /applyPayLink\(location\.href, "Merchant link"\)/);
  assert.match(paySrc, /event\.key === "Enter"/);
});

test("scan box readable in dark mode and marker bumped", () => {
  assert.match(payHtml, /\.scanbox\{[^}]*background:#f4f8fc;color:var\(--ink\)/);
  assert.match(payHtml, /html\[data-theme="dark"\] \.scanbox\{background:#12181f;color:#eef4fa/);
  assert.match(payHtml, /html\[data-theme="dark"\] #scan-status\{color:#a9bccb\}/);
  assert.match(payHtml, /html\[data-theme="dark"\] #out p\{background:#12181f;color:#eef4fa/);
  assert.match(payHtml, /merchant-main-customer-pay-darklog-customer-qr-scan-2026-12-24/);
  for (const src of [payHtml, paySrc, payLinkSrc]) {
    assert.doesNotMatch(src, /[\u2013\u2014]/);
  }
});
