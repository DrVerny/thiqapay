import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  retryPublicDecrypt,
  isGatewayNotReadyError,
  GatewayNotReadyError
} from "../seal-finalize-retry.mjs";

const coreSrc = readFileSync(new URL("../thiqa-seal-core.mjs", import.meta.url), "utf8");
const payHtml = readFileSync(new URL("../index.html", import.meta.url), "utf8"); // customer pay mode, joined app
const indexHtml = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const merchantSrc = readFileSync(new URL("../merchant-src.js", import.meta.url), "utf8");

function gatewayError() {
  return new Error(
    "Public decryption: Relayer API error [readiness_check_timed_out]: " +
    "Ciphertext not ready for decryption on the gateway chain status: 503"
  );
}

test("gateway readiness errors are recognised, other errors are not", () => {
  assert.equal(isGatewayNotReadyError(gatewayError()), true);
  assert.equal(isGatewayNotReadyError(new Error("status: 503")), true);
  assert.equal(isGatewayNotReadyError(new Error("user rejected transaction")), false);
  assert.equal(isGatewayNotReadyError(null), false);
});

test("publicDecrypt retries with backoff and then succeeds", async () => {
  let calls = 0;
  const waits = [];
  const sleeps = [];
  const result = await retryPublicDecrypt(
    async () => {
      calls += 1;
      if (calls < 3) throw gatewayError();
      return { clearValues: { handle: true }, decryptionProof: "0xproof" };
    },
    {
      delaysMs: [5000, 10000, 15000],
      sleep: async ms => { sleeps.push(ms); },
      onWait: info => { waits.push(info); }
    }
  );
  assert.equal(calls, 3);
  assert.deepEqual(sleeps, [5000, 10000]);
  assert.equal(waits.length, 2);
  assert.equal(waits[0].attempt, 1);
  assert.equal(waits[1].nextAttempt, 3);
  assert.equal(result.decryptionProof, "0xproof");
});

test("publicDecrypt gives up with a friendly typed error after the retry window", async () => {
  let calls = 0;
  const sleeps = [];
  await assert.rejects(
    retryPublicDecrypt(
      async () => { calls += 1; throw gatewayError(); },
      {
        delaysMs: [1000, 2000],
        sleep: async ms => { sleeps.push(ms); }
      }
    ),
    error => {
      assert.ok(error instanceof GatewayNotReadyError);
      assert.equal(error.code, "THIQA_GATEWAY_NOT_READY");
      assert.equal(error.attempts, 3);
      return true;
    }
  );
  assert.equal(calls, 3);
  assert.deepEqual(sleeps, [1000, 2000]);
});

test("publicDecrypt does not retry non gateway errors", async () => {
  let calls = 0;
  await assert.rejects(
    retryPublicDecrypt(
      async () => { calls += 1; throw new Error("invalid proof handle"); },
      { delaysMs: [1000], sleep: async () => {} }
    ),
    /invalid proof handle/
  );
  assert.equal(calls, 1);
});

test("retry window stops when elapsed time would pass the cap", async () => {
  let calls = 0;
  let clock = 0;
  await assert.rejects(
    retryPublicDecrypt(
      async () => { calls += 1; clock += 240000; throw gatewayError(); },
      {
        delaysMs: [60000, 60000],
        maxElapsedMs: 300000,
        now: () => clock,
        sleep: async ms => { clock += ms; }
      }
    ),
    error => error instanceof GatewayNotReadyError
  );
  assert.equal(calls, 2);
});

test("finalize disables duplicate taps and keeps escrow safe wording, merchant and customer", () => {
  assert.match(payHtml, /id="finalize-btn" onclick="finalizeSealed\(\)">Finalize payment<\/button>/);
  assert.match(payHtml, /button:disabled/);
  assert.match(payHtml, /do not pay again/);
  assert.match(indexHtml, /id="merchant-finalize-btn"[^>]*onclick="finalizeSealedRequest\(\)">Finalize payment<\/button>/);
  assert.match(indexHtml, /do not create or pay again/);
  for (const src of [coreSrc, merchantSrc]) {
    assert.match(src, /finalizeRunning/);
    assert.match(src, /retryPublicDecrypt\(/);
    assert.match(src, /Waiting for Zama gateway to prepare the settle proof/);
    assert.match(src, /Payment is escrowed and safe\. Do not create or pay again/);
    assert.match(src, /Wait 1 minute, then tap Finalize payment again with the same Request ID/);
    assert.match(src, /Your payment is escrowed and safe/);
  }
  assert.match(coreSrc, /if \(finalizeRunning\) \{ log\("Finalize already running/);
  assert.match(merchantSrc, /if \(finalizeRunning\) return log\("Finalize already running/);
  // Sign in gates are preserved at the start of finalize.
  const coreAt = coreSrc.indexOf("async function finalize(");
  assert.match(coreSrc.slice(coreAt, coreAt + 400), /await ensure\(\)/);
  const merchantAt = merchantSrc.indexOf("window.merchantFinalizeSealed");
  assert.match(merchantSrc.slice(merchantAt, merchantAt + 400), /await ensureMerchant\(\)/);
});
