import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ethers } from "ethers";
import {
  THIQA,
  thiqaAbi,
  microFromValue,
  safeLogHtml,
  assertWalletState,
  parseCreatedRequestReceipt,
  validateExistingRequest,
  validatePayableRequest
} from "../thiqa-seal-core.mjs";
import { parsePayLink } from "../pay-link.mjs";
import { createAssistantGuard, createServer } from "../server/bills-server.mjs";

const read = (name) => readFileSync(new URL("../" + name, import.meta.url), "utf8");
const MERCHANT = "0x7E2aCC50d0eE6Ee27A26F7Ec8bEAf9072b853351";
const CUSTOMER = "0xd91B80749D7dE3225cB5e916694CC6E8C2066221";
const ZERO = "0x0000000000000000000000000000000000000000";

function paymentRequestedLog(id, overrides = {}) {
  const iface = new ethers.Interface(thiqaAbi);
  const fragment = iface.getEvent("PaymentRequested");
  const encoded = iface.encodeEventLog(fragment, [
    id,
    overrides.merchant || MERCHANT,
    overrides.currency || "NGN",
    overrides.reference || "THQ-ABC123",
    overrides.mode == null ? 1 : overrides.mode
  ]);
  return {
    address: overrides.address || THIQA,
    topics: encoded.topics,
    data: encoded.data
  };
}

function requestArray(overrides = {}) {
  return [
    overrides.merchant || MERCHANT,
    overrides.currency || "NGN",
    overrides.reference || "THQ-ABC123",
    overrides.status == null ? 0 : overrides.status,
    overrides.payer || ZERO,
    overrides.createdAt || 1000n,
    overrides.mode == null ? 1 : overrides.mode,
    overrides.expiresAt == null ? 2000000000n : overrides.expiresAt
  ];
}

test("merchant Request ID comes from verified PaymentRequested receipt log", () => {
  const receipt = {
    logs: [
      paymentRequestedLog(41, { address: CUSTOMER }),
      paymentRequestedLog(42, { reference: "THQ-OTHER1" }),
      paymentRequestedLog(43)
    ]
  };
  assert.equal(parseCreatedRequestReceipt(receipt, {
    merchant: MERCHANT,
    reference: "THQ-ABC123",
    currency: "NGN",
    mode: 1
  }), "43");
  assert.throws(() => parseCreatedRequestReceipt(receipt, {
    merchant: CUSTOMER,
    reference: "THQ-ABC123",
    currency: "NGN",
    mode: 1
  }), /could not verify its PaymentRequested event/);
  assert.throws(() => parseCreatedRequestReceipt({
    logs: [paymentRequestedLog(43), paymentRequestedLog(44)]
  }, {
    merchant: MERCHANT,
    reference: "THQ-ABC123",
    currency: "NGN",
    mode: 1
  }), /could not verify its PaymentRequested event/);
});

test("customer amount parser is exact, capped and rejects unsafe forms", () => {
  assert.equal(microFromValue("0.000001"), 1n);
  assert.equal(microFromValue("3.225806"), 3225806n);
  assert.equal(microFromValue("1,000,000"), 1000000000000n);
  assert.equal(microFromValue("1000000.000000"), 1000000000000n);
  for (const bad of ["", "0", "0.000000", "-1", "1e6", "1.0000001", "1000000.000001", "9999999", "12,34", "1,0000", "abc"]) {
    assert.throws(() => microFromValue(bad), /amount|Amount/, bad);
  }
});

test("pay link rejects unknown currency, duplicates and excessive amount", () => {
  assert.throws(
    () => parsePayLink("index.html?mode=customer&request=6&amount=5&currency=USDT"),
    /unknown settlement currency/
  );
  assert.throws(
    () => parsePayLink("index.html?mode=customer&request=6&request=7&amount=5"),
    /repeats the Request ID/
  );
  assert.throws(
    () => parsePayLink("index.html?mode=customer&request=6&requestId=6&amount=5"),
    /repeats the Request ID/
  );
  assert.throws(
    () => parsePayLink("index.html?mode=customer&request=6&amount=5&amount=6"),
    /repeats the amount/
  );
  assert.throws(
    () => parsePayLink("index.html?mode=customer&request=6&amount=1000000.000001"),
    /amount in this link is not valid/
  );
  assert.throws(() => parsePayLink("123456789012345678901"), /Request ID is not valid/);
  assert.equal(
    parsePayLink("index.html?mode=customer&request=6&amount=5").currency,
    "cUSDCMock"
  );
});

test("customer guard rejects nonexistent, expired and mismatched requests", () => {
  assert.throws(() => validatePayableRequest({
    requestId: "10",
    request: requestArray(),
    nextRequestId: 10n,
    payerAccount: CUSTOMER
  }), /does not exist/);
  assert.throws(() => validatePayableRequest({
    requestId: "9",
    request: requestArray({ merchant: ZERO }),
    nextRequestId: 10n,
    payerAccount: CUSTOMER
  }), /does not exist/);
  assert.throws(() => validatePayableRequest({
    requestId: "9",
    request: requestArray({ expiresAt: 0n }),
    nextRequestId: 10n,
    payerAccount: CUSTOMER
  }), /does not exist/);
  assert.throws(() => validatePayableRequest({
    requestId: "9",
    request: requestArray({ expiresAt: 1000n }),
    nextRequestId: 10n,
    payerAccount: CUSTOMER,
    nowMs: 1000000
  }), /has expired/);
  assert.throws(() => validatePayableRequest({
    requestId: "9",
    request: requestArray(),
    nextRequestId: 10n,
    expectedReference: "THQ-WRONG1",
    payerAccount: CUSTOMER
  }), /reference does not match/);
  assert.throws(() => validatePayableRequest({
    requestId: "9",
    request: requestArray(),
    nextRequestId: 10n,
    expectedCurrency: "USDT",
    payerAccount: CUSTOMER
  }), /unknown settlement currency/);
  assert.throws(() => validatePayableRequest({
    requestId: "9",
    request: requestArray(),
    nextRequestId: 10n,
    expectedDisplayCurrency: "USD",
    payerAccount: CUSTOMER
  }), /currency does not match/);
  assert.throws(() => validatePayableRequest({
    requestId: "9",
    request: requestArray({ status: 1 }),
    nextRequestId: 10n,
    payerAccount: CUSTOMER
  }), /not Open/);
  assert.throws(() => validatePayableRequest({
    requestId: "9",
    request: requestArray(),
    nextRequestId: 10n,
    payerAccount: MERCHANT
  }), new RegExp(MERCHANT));
  const checked = validateExistingRequest({
    requestId: "9",
    request: requestArray(),
    nextRequestId: 10n,
    expectedReference: "THQ-ABC123",
    expectedCurrency: "cUSDCMock",
    expectedDisplayCurrency: "NGN"
  });
  assert.equal(checked.merchant, MERCHANT);
});

test("wallet state recheck requires chain 97 and captured account", async () => {
  const good = {
    async request({ method }) {
      if (method === "eth_chainId") return "0x61";
      if (method === "eth_accounts") return [CUSTOMER];
      throw new Error("unexpected " + method);
    }
  };
  assert.equal(await assertWalletState(CUSTOMER, good), CUSTOMER);
  await assert.rejects(() => assertWalletState(MERCHANT, good), /account changed/);
  const wrongChain = {
    async request({ method }) {
      if (method === "eth_chainId") return "0x1";
      return [CUSTOMER];
    }
  };
  await assert.rejects(() => assertWalletState(CUSTOMER, wrongChain), /Wrong network/);
});

test("safe log HTML escapes provider values and keeps only safe markup", () => {
  const hash = "0x" + "ab".repeat(32);
  const html = safeLogHtml(
    "<b>Safe</b> <script>alert(1)</script> <img src=x onerror=alert(1)> " +
    '<a href="https://evil.example">bad</a> ' +
    '<a href="https://testnet.bscscan.com/tx/' + hash + '">tx</a>'
  );
  assert.match(html, /<b>Safe<\/b>/);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /&lt;img/);
  assert.doesNotMatch(html, /<script|<img|href="https:\/\/evil/);
  assert.match(html, /href="https:\/\/testnet\.bscscan\.com\/tx\/0x/);
});

test("merchant and legacy create verify receipt before link or persistence", () => {
  const merchant = read("merchant-src.js");
  const create = merchant.slice(
    merchant.indexOf("window.merchantCreateSealed"),
    merchant.indexOf("window.merchantFinalizeSealed")
  );
  assert.doesNotMatch(create, /nextRequestId/);
  assert.ok(create.indexOf("parseCreatedRequestReceipt") < create.indexOf("showCustomerLink"));
  assert.ok(create.indexOf("parseCreatedRequestReceipt") < create.indexOf("thiqapay-last-created-request"));
  assert.match(create, /await assertMerchantAccount\(merchantAccount\);[\s\S]*createRequest/);

  const seal = read("seal-src.js");
  const sealCreate = seal.slice(
    seal.indexOf("window.createSealed"),
    seal.indexOf("window.getTestTokens")
  );
  assert.doesNotMatch(sealCreate, /nextRequestId/);
  assert.match(sealCreate, /parseCreatedRequestReceipt/);
});

test("customer mint and pay capture target, lock fields and ignore stale status", () => {
  const pay = read("pay-src.js");
  assert.match(pay, /let mintRunning = false;/);
  assert.match(pay, /let payRunning = false;/);
  assert.match(pay, /let statusSeq = 0;/);
  assert.match(pay, /let finalizeSeq = 0;/);
  assert.match(pay, /setPaymentFieldsDisabled\(true\)/);
  assert.match(pay, /activePaymentCapture = captured;/);
  assert.match(pay, /restoreCapturedFields\(activePaymentCapture\)/);
  assert.match(pay, /seq !== statusSeq/);
  assert.match(pay, /Paying to merchant wallet " \+ merchantWallet \+/);
  assert.doesNotMatch(pay, /merchantWallet\.slice/);
  assert.match(pay, /await session\.assertAccount\(captured\.account\);[\s\S]*confidentialTransferAndCall/);
});

test("app and index verify wallet and render free text safely", () => {
  const app = read("app.js");
  const index = read("index.html");
  assert.match(app, /async function assertAppWalletState/);
  assert.match(app, /method: "eth_chainId"/);
  assert.match(index, /qrcodejs\/1\.0\.0\/qrcode\.min\.js" integrity="sha512-/);
  assert.match(index, /crossorigin="anonymous" referrerpolicy="no-referrer"/);
  assert.match(index, /function validStoredLogo/);
  assert.match(index, /function setLogoImage/);
  assert.match(index, /esc\(exchange\)/);
  assert.match(index, /esc\(network\)/);
  assert.match(index, /option\.textContent=x/);
  assert.doesNotMatch(index, /top\.innerHTML='<img src="'\+dataUrl/);
  assert.doesNotMatch(index, /box\.innerHTML=logo\?'<img src="'\+logo/);
});

test("assistant guard limits rate, concurrency and daily Laser spend", () => {
  let now = Date.parse("2026-12-28T00:00:00.000Z");
  const guard = createAssistantGuard({
    env: {
      ASSISTANT_RATE_LIMIT: "2",
      ASSISTANT_RATE_WINDOW_MS: "60000",
      ASSISTANT_MAX_CONCURRENT: "1",
      ASSISTANT_DAILY_LASER_LIMIT: "1"
    },
    nowImpl: () => now
  });
  const first = guard.acquire("client-a", true);
  assert.equal(first.ok, true);
  assert.equal(guard.acquire("client-b", false).ok, false);
  first.release();
  assert.equal(guard.acquire("client-b", true).ok, false);
  const second = guard.acquire("client-a", false);
  assert.equal(second.ok, true);
  second.release();
  assert.equal(guard.acquire("client-a", false).ok, false);
  now += 61000;
  const afterWindow = guard.acquire("client-a", false);
  assert.equal(afterWindow.ok, true);
  afterWindow.release();
});

test("assistant endpoint returns 429 and VTpass live calls stay disabled", async () => {
  let fetchCalls = 0;
  const server = createServer({
    env: {
      ASSISTANT_RATE_LIMIT: "1",
      VTPASS_API_KEY: "test-key",
      VTPASS_SECRET_KEY: "test-secret",
      ALLOW_LIVE_VTPASS: "false"
    },
    fetchImpl: async () => {
      fetchCalls += 1;
      throw new Error("live fetch must not run");
    }
  });
  await new Promise((resolve) => server.listen(0, resolve));
  try {
    const base = "http://127.0.0.1:" + server.address().port;
    const first = await fetch(base + "/api/assistant/parse", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: "Pay 5000 IKEDC electricity meter 1234567890" })
    });
    assert.equal(first.status, 200);
    const second = await fetch(base + "/api/assistant/parse", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: "Pay 5000 IKEDC electricity meter 1234567890" })
    });
    assert.equal(second.status, 429);
    assert.ok(second.headers.get("retry-after"));

    const pay = await fetch(base + "/api/bills/pay", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        confirm: true,
        provider: "AEDC",
        ref: "1234567890",
        amount: 5000
      })
    });
    assert.equal(pay.status, 200);
    const body = await pay.json();
    assert.equal(body.mock, true);
    assert.equal(body.liveDisabled, true);
    assert.equal(fetchCalls, 0);
  } finally {
    server.close();
  }
});
