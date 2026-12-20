import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { parseBillText, createServer } from "../server/bills-server.mjs";

const require = createRequire(import.meta.url);
const { settlementOutcome, toUsdt } = require("../app.js");

test("merchant-choice settlement: exact settles", () => {
  assert.equal(settlementOutcome(5000, 5000, "Exact only, refund if not exact"), "paid-in-full");
  assert.equal(settlementOutcome(5000, 5000, "Accept partial payment"), "paid-in-full");
});

test("merchant-choice settlement: partial follows merchant policy", () => {
  assert.equal(settlementOutcome(5000, 3000, "Accept partial payment"), "partial-accepted");
  assert.equal(settlementOutcome(5000, 3000, "Exact only, refund if not exact"), "underpay-refund");
});

test("merchant-choice settlement: overpay always refunds", () => {
  assert.equal(settlementOutcome(5000, 6000, "Accept partial payment"), "overpay-refund");
  assert.equal(settlementOutcome(5000, 6000, "Exact only, refund if not exact"), "overpay-refund");
});

test("demo rate conversion", () => {
  assert.equal(toUsdt(1550, "NGN"), 1);
  assert.equal(toUsdt(2, "BNB"), 1300);
});

test("assistant parser: meter number is not the amount", () => {
  const bill = parseBillText("meter 1234567890 pay 5k AEDC electricity");
  assert.equal(bill.amount, 5000);
  assert.equal(bill.provider, "AEDC");
  assert.equal(bill.ref, "1234567890");
  assert.equal(bill.needsConfirm, true);
});

test("bills server refuses payment without merchant confirm", async () => {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, resolve));
  try {
    const port = server.address().port;
    const res = await fetch("http://127.0.0.1:" + port + "/api/bills/pay", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider: "AEDC", ref: "1234567890", amount: 5000 })
    });
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.match(body.error, /confirm/i);
  } finally {
    server.close();
  }
});
