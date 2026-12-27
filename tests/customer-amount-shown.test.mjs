import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parsePayLink } from "../pay-link.mjs";

const read = (name) => readFileSync(new URL("../" + name, import.meta.url), "utf8");
const indexHtml = read("index.html");
const merchantSrc = read("merchant-src.js");
const payHtml = read("index.html"); // customer pay mode, joined app
const paySrc = read("pay-src.js");
const payLinkSrc = read("pay-link.mjs");
const sealHtml = read("seal.html");
const readme = read("README.md");

test("merchant link and QR include display amount and original display", () => {
  assert.match(merchantSrc, /function customerPayUrl\(id, ref, sealedText, displayText\)/);
  assert.match(merchantSrc, /url\.searchParams\.set\("amount", sealedText\);/);
  assert.match(merchantSrc, /url\.searchParams\.set\("currency", "cUSDCMock"\);/);
  assert.match(merchantSrc, /url\.searchParams\.set\("display", displayText\);/);
  assert.match(merchantSrc, /const displayText = amountText \+ " " \+ cur;/);
  assert.match(merchantSrc, /showCustomerLink\(requestId, createdReference, sealedText, displayText\)/);
  assert.match(merchantSrc, /new window\.QRCode\(qrEl, \{ text: link/);
  // Honest copy in merchant UI and summary.
  assert.match(merchantSrc, /Anyone with the link or QR can see the amount to pay\. The amount stays sealed on chain, public proof is only Paid or Refunded\./);
  assert.match(indexHtml, /customer QR link shows the amount to pay, anyone with the link or QR can see it, the amount stays sealed on chain and public proof is only Paid or Refunded/);
  assert.match(indexHtml, /Customer sees this amount to pay in your QR and link/);
  assert.match(indexHtml, /formatSealedMicro\(micro\)/);
  assert.doesNotMatch(indexHtml + merchantSrc, /carry no amount|No amount inside it|never sits inside the customer QR/);
});

test("parsePayLink accepts amount, validates positive max 6dp", () => {
  assert.deepEqual(
    parsePayLink("pay.html?request=6&reference=THQ-N8GN7R&amount=3.225806&currency=cUSDCMock&display=5000%20NGN"),
    { requestId: "6", reference: "THQ-N8GN7R", amount: "3.225806", currency: "cUSDCMock", display: "5000 NGN", hadAmount: true }
  );
  assert.equal(parsePayLink("pay.html?request=6&amount=5").amount, "5");
  assert.equal(parsePayLink("pay.html?request=6&amount=0.000001").amount, "0.000001");
  for (const bad of ["0", "0.000000", "-1", "1.1234567", "abc", "1e3", ".5"]) {
    assert.throws(
      () => parsePayLink("pay.html?request=6&amount=" + encodeURIComponent(bad)),
      /amount in this link is not valid/,
      bad
    );
  }
  // No amount: customer enters the amount the merchant told them.
  assert.deepEqual(
    parsePayLink("pay.html?request=6&reference=THQ-N8GN7R"),
    { requestId: "6", reference: "THQ-N8GN7R", amount: "", currency: "cUSDCMock", display: "", hadAmount: false }
  );
  // Junk display is dropped, amount still loads.
  assert.equal(parsePayLink("pay.html?request=6&amount=2&display=%3Cscript%3E").display, "");
});

test("customer sees big Amount to pay card, prefilled exact, editable", () => {
  assert.match(payHtml, /id="amount-to-pay-card"[^>]*aria-label="Amount to pay"/);
  assert.match(payHtml, />Amount to pay<\/div>/);
  assert.match(payHtml, /id="amount-to-pay-value"/);
  assert.match(payHtml, /id="amount-to-pay-detail"/);
  assert.match(payHtml, /\.amountcard\{background:#fff3bf;color:var\(--ink\)/);
  assert.match(payHtml, /\.amountvalue\{font-size:36px;font-weight:900/);
  assert.match(payHtml, /html\[data-theme="dark"\] \.amountcard\{background:#2a2410;color:#eef4fa/);
  assert.match(payHtml, /html\[data-theme="dark"\] \.amountcard \.amountvalue\{color:var\(--yellow\)\}/);
  // Card sits in first panel, before scan controls.
  assert.ok(payHtml.indexOf('id="amount-to-pay-card"') < payHtml.indexOf('id="scan-qr-btn"'));
  // Prefill exact, mint and pay use that input amount.
  assert.match(paySrc, /function showAmountToPay\(amount, currency, display\)/);
  assert.match(paySrc, /valueEl\.textContent = amount \+ " " \+ \(currency \|\| "cUSDCMock"\)/);
  assert.match(paySrc, /if \(input\) input\.value = amount;/);
  assert.match(paySrc, /const micro = amountMicro\(\); \/\/ Exact amount only, never double\./);
  assert.doesNotMatch(paySrc, /amountMicro\(\) \* 2/);
  // No amount in link wording.
  assert.match(paySrc, /No amount in this link\. Enter the amount the merchant told you on the Connect panel\./);
  assert.match(payHtml, /No amount in the link, enter the amount the merchant told you on the Connect panel/);
  // Scan, paste and direct link all go through the amount parser,
  // and the address bar keeps the amount.
  assert.match(paySrc, /applyPayLink\(raw, "Merchant QR", true\)/);
  assert.match(paySrc, /applyPayLink\(input\.value, "Pasted link", true\)/);
  assert.match(paySrc, /applyPayLink\(location\.href, "Merchant link"\)/);
  assert.match(paySrc, /cleanParams\.set\("amount", parsed\.amount\);/);
  assert.doesNotMatch(paySrc + payHtml + payLinkSrc, /amount, it was ignored|carries no amount|carry no amount/);
});

test("seal redirect keeps amount, README honest, markers, no long dashes", () => {
  assert.doesNotMatch(sealHtml, /qs\.delete\("amount"\)/);
  assert.match(readme, /amount=3\.225806&currency=cUSDCMock/);
  assert.match(readme, /Anyone with the link or QR can see the\namount to pay\. The amount stays sealed on chain, public proof is only\nPaid or Refunded/);
  assert.match(readme, /big Amount to pay card under the paste box/);
  for (const html of [indexHtml, payHtml, sealHtml]) {
    assert.match(html, /customer-qr-scan-amount-shown-horizontal-joined-one-app-paste-first-customer-fixall-link-encoding-2026-12-24/);
  }
  for (const src of [indexHtml, merchantSrc, payHtml, paySrc, payLinkSrc, sealHtml, readme]) {
    assert.doesNotMatch(src, /[\u2013\u2014]/);
  }
});
