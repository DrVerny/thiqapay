import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parsePayLink } from "../pay-link.mjs";

const read = (name) => readFileSync(new URL("../" + name, import.meta.url), "utf8");
const indexHtml = read("index.html");
const merchantSrc = read("merchant-src.js");
const paySrc = read("pay-src.js");
const payLinkSrc = read("pay-link.mjs");

test("corrupted copied link with currency sign still parses amount and display", () => {
  const corrupted = "https://drverny.github.io/thiqapay/index.html?mode=customer&request=9&reference=THQ-N8GN7R&amount=3.225806¤cy=cUSDCMock&display=5000%20NGN";
  assert.deepEqual(parsePayLink(corrupted), {
    requestId: "9", reference: "THQ-N8GN7R", amount: "3.225806",
    currency: "cUSDCMock", display: "5000 NGN", hadAmount: true
  });
  // Entity and percent encoded forms of the same corruption.
  assert.equal(parsePayLink("index.html?request=9&amount=3.225806&curren;cy=cUSDCMock&display=5000%20NGN").amount, "3.225806");
  assert.equal(parsePayLink("index.html?request=9&amount=3.225806%C2%A4cy=cUSDCMock").currency, "cUSDCMock");
  assert.match(payLinkSrc, /repairCorruptedCurrency/);
});

test("customer link built with URLSearchParams and shown as DOM anchor text", () => {
  assert.match(merchantSrc, /const url = new URL\(base \+ "index\.html"\);/);
  for (const key of ["mode", "request", "reference", "amount", "currency", "display"]) {
    assert.match(merchantSrc, new RegExp('url\\.searchParams\\.set\\("' + key + '"'), key);
  }
  // Copying the visible link must give &currency=, never the
  // currency sign. DOM anchor textContent, no innerHTML anchor.
  assert.match(merchantSrc, /const anchor = document\.createElement\("a"\);/);
  assert.match(merchantSrc, /anchor\.href = link;/);
  assert.match(merchantSrc, /anchor\.textContent = link;/);
  assert.match(merchantSrc, /linkEl\.replaceChildren\(anchor\);/);
  assert.doesNotMatch(merchantSrc + indexHtml, /innerHTML\s*=\s*['"][^'"]*<a href/);
  assert.match(indexHtml, /sealAnchor\.textContent=link/);
  assert.match(indexHtml, /u\.searchParams\.set\('mode','customer'\)/);
  // QR encodes the same clean link string.
  assert.match(merchantSrc, /new window\.QRCode\(qrEl, \{ text: link/);
  // Customer address bar rewrite also uses URLSearchParams, so a
  // corrupted link is cleaned on open.
  assert.match(paySrc, /const cleanParams = new URLSearchParams\(\);/);
  assert.match(paySrc, /cleanParams\.set\("currency", parsed\.currency\);/);
});

test("fresh reference per created request, created link snapshot immutable", () => {
  // Reference captured at create, used on chain and in the link.
  assert.match(merchantSrc, /const createdReference = reference;/);
  assert.match(merchantSrc, /createRequest\(enc\.encryptedValues\[0\], enc\.inputProof, cur, createdReference, mode, 3600\)/);
  assert.match(merchantSrc, /showCustomerLink\(requestId, createdReference, sealedText, displayText\)/);
  // Immutable snapshot stored as one record.
  assert.match(merchantSrc, /lastCreated = \{ requestId, reference: createdReference, sealedText, displayText, link \};/);
  assert.match(merchantSrc, /localStorage\.setItem\("thiqapay-last-created-request", JSON\.stringify\(lastCreated\)\)/);
  // Field rotates to a fresh reference after success, never the
  // created one, and amount or policy change rotates a stale field.
  assert.match(merchantSrc, /rotateReference\(createdReference\);/);
  assert.match(merchantSrc, /function freshReference\(exclude\)/);
  assert.match(merchantSrc, /next === lastCreated\.reference/);
  assert.match(merchantSrc, /for \(const id of \["amt", "cur", "use", "mode"\]\)/);
  assert.match(merchantSrc, /if \(lastCreated && reference === lastCreated\.reference\) rotateReference\(reference\);/);
  // Reload restores the snapshot exact reference and amount, not
  // the current next-reference field.
  assert.match(merchantSrc, /showCustomerLink\(lastCreated\.requestId, lastCreated\.reference,/);
  assert.doesNotMatch(merchantSrc, /showCustomerLink\(requestId, reference,/);
});

test("bottom nav icons are clean inline SVG, no emoji or glyph icons", () => {
  const merchantNav = indexHtml.match(/<nav class="bottomnav merchant-only"[\s\S]*?<\/nav>/)[0];
  const customerNav = indexHtml.match(/<nav class="bottomnav customer-nav"[\s\S]*?<\/nav>/)[0];
  for (const nav of [merchantNav, customerNav]) {
    assert.doesNotMatch(nav, /[\u{1F000}-\u{1FAFF}\u2600-\u27BF\u2300-\u23FF▦⌂⇄✦☰]/u);
    for (const button of nav.match(/<button[\s\S]*?<\/button>/g)) {
      assert.match(button, /<span class="nic"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">/);
    }
  }
  assert.equal((merchantNav.match(/<svg /g) || []).length, 6);
  assert.equal((customerNav.match(/<svg /g) || []).length, 3);
  // Customer: QR scan corners, wallet outline, sealed shield check.
  assert.match(customerNav, /id="nav-scan"[\s\S]*?M7\.5 12h9/);
  assert.match(customerNav, /id="nav-connect"[\s\S]*?M4 10h16/);
  assert.match(customerNav, /id="nav-pay"[\s\S]*?m9 11\.8 2\.2 2\.2L15\.5 9\.5/);
  // Active yellow pill, inactive muted, dark readable.
  assert.match(indexHtml, /\.bottomnav button\{[^}]*color:var\(--muted\)/);
  assert.match(indexHtml, /\.bottomnav button\.active \.nic\{background:var\(--yellow\);color:var\(--blue\);border-radius:999px/);
  assert.match(indexHtml, /\.bottomnav button \.nic svg\{width:22px;height:22px;fill:none;stroke:currentColor/);
  assert.match(indexHtml, /html\[data-theme="dark"\] \.bottomnav\{background:#161d25\}/);
});

test("markers bumped, no long dashes in changed files", () => {
  for (const html of [indexHtml, read("pay.html"), read("seal.html")]) {
    assert.match(html, /customer-fixall-link-encoding-2026-12-24/);
  }
  for (const src of [indexHtml, merchantSrc, paySrc, payLinkSrc]) {
    assert.doesNotMatch(src, /[–—]/);
  }
});

test("scan success shows scanned link, fills paste box and auto-applies", () => {
  assert.match(indexHtml, /id="scanned-link-box"/);
  assert.match(indexHtml, /<b>Scanned link<\/b><p id="scanned-link-text"><\/p>/);
  assert.match(indexHtml, /#scanned-link-box\.show\{display:block\}/);
  assert.match(paySrc, /pasteInput\.value = raw;/);
  assert.match(paySrc, /scannedText\.textContent = raw;/);
  assert.match(paySrc, /scannedBox\.classList\.add\("show"\);/);
  // Auto-apply with advance slides to Connect and shows amount.
  assert.match(paySrc, /applyPayLink\(raw, "Merchant QR", true\);/);
  assert.match(paySrc, /showAmountToPay\(parsed\.amount, parsed\.currency, parsed\.display\)/);
});

test("merchant QR shows customer link under QR with Copy link button", () => {
  const qrAt = indexHtml.indexOf('<div id="qr"></div>');
  const linkAt = indexHtml.indexOf('id="customer-pay-link"');
  const copyAt = indexHtml.indexOf('id="copy-customer-link-btn"');
  assert.ok(qrAt >= 0 && linkAt > qrAt && copyAt > linkAt);
  assert.match(indexHtml, /onclick="merchantCopyCustomerLink\(\)">Copy link<\/button>/);
  assert.match(merchantSrc, /window\.merchantCopyCustomerLink = async \(\) => \{/);
  assert.match(merchantSrc, /navigator\.clipboard\.writeText\(shownCustomerLink\)/);
  assert.match(merchantSrc, /shownCustomerLink = link;/);
  assert.match(merchantSrc, /copyBtn\.style\.display = "block";/);
});
