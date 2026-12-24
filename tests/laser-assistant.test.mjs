import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  assistantParse,
  createServer,
  LASER_MAX_ATTEMPTS,
  LASER_MAX_TOKENS,
  LASER_MODEL,
  LASER_REASONING_EFFORT,
  LASER_TIMEOUT_MS
} from "../server/bills-server.mjs";

function laserReply(content) {
  return {
    ok: true,
    status: 200,
    json: async () => ({ choices: [{ message: { content } }] })
  };
}

test("Laser Blue success: strict JSON bill, key only in server header", async () => {
  let seenUrl = "";
  let seenOptions = null;
  const fetchImpl = async (url, options) => {
    seenUrl = url;
    seenOptions = options;
    return laserReply(JSON.stringify({
      billType: "Electricity",
      provider: "IKEDC",
      amountNGN: 5000,
      number: "1234567890",
      schoolKind: "",
      schoolName: ""
    }));
  };
  const result = await assistantParse("Pay 5k IKEDC electricity meter 1234567890", {
    env: { FORTYTWO_API_KEY: "test-server-key" },
    fetchImpl
  });
  assert.equal(seenUrl, "https://api.fortytwo.network/v1/chat/completions");
  assert.equal(seenOptions.headers.Authorization, "Bearer test-server-key");
  const sent = JSON.parse(seenOptions.body);
  assert.equal(sent.model, LASER_MODEL);
  assert.equal(sent.model, "fortytwo/laser-blue");
  assert.equal(LASER_REASONING_EFFORT, "none");
  assert.equal(sent.reasoning_effort, "none", "bill extraction turns reasoning off, not the medium default");
  assert.equal(LASER_MAX_TOKENS, 200);
  assert.equal(sent.max_tokens, 200, "reply capped, not the model max default");
  assert.equal(sent.temperature, 0);
  assert.deepEqual(sent.response_format, { type: "json_object" });
  assert.equal(result.source, "laser-blue-server");
  assert.equal(result.bill.billType, "Electricity");
  assert.equal(result.bill.provider, "IKEDC");
  assert.equal(result.bill.amountNGN, 5000);
  assert.equal(result.bill.number, "1234567890");
  assert.equal(result.bill.needsConfirm, true);
  assert.equal(result.needsConfirm, true);
});

test("Laser Blue school fees: school fields validated", async () => {
  const fetchImpl = async () => laserReply(JSON.stringify({
    billType: "School fees",
    provider: "",
    amountNGN: 75000,
    number: "2026001234",
    schoolKind: "University",
    schoolName: "Ahmadu Bello University, Zaria (ABU)"
  }));
  const result = await assistantParse("Pay 75k ABU school fees 2026001234", {
    env: { FORTYTWO_API_KEY: "test-server-key" },
    fetchImpl
  });
  assert.equal(result.source, "laser-blue-server");
  assert.equal(result.bill.schoolKind, "University");
  assert.match(result.bill.schoolName, /Ahmadu Bello/);
  assert.equal(result.bill.amountNGN, 75000);
});

test("Laser Blue timeout is 60 seconds and unreachable first try retries once", async () => {
  assert.equal(LASER_TIMEOUT_MS, 60000);
  assert.equal(LASER_MAX_ATTEMPTS, 2);
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    if (calls === 1) {
      const error = new Error("aborted");
      error.name = "AbortError";
      throw error;
    }
    return laserReply(JSON.stringify({
      billType: "Electricity",
      provider: "IKEDC",
      amountNGN: 5000,
      number: "1234567890",
      schoolKind: "",
      schoolName: ""
    }));
  };
  const result = await assistantParse("Pay 5k IKEDC electricity meter 1234567890", {
    env: { FORTYTWO_API_KEY: "test-server-key" },
    fetchImpl,
    laserRetryDelayMs: 0
  });
  assert.equal(calls, 2);
  assert.equal(result.source, "laser-blue-server");
  assert.equal(result.attempts, 2);
});

test("Laser Blue unreachable twice only then falls back to demo parser", async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    throw new Error("network unreachable");
  };
  const result = await assistantParse("Pay 5k IKEDC electricity meter 1234567890", {
    env: { FORTYTWO_API_KEY: "test-server-key" },
    fetchImpl,
    laserRetryDelayMs: 0
  });
  assert.equal(calls, 2);
  assert.equal(result.source, "local-demo-parser");
  assert.equal(result.reason, "laser-unreachable");
  assert.equal(result.attempts, 2);
  assert.equal(result.bill.provider, "IKEDC");
});

test("hanging Laser fetch ignoring abort still answers demo after both tries", async () => {
  let calls = 0;
  const fetchImpl = () => {
    calls += 1;
    return new Promise(() => {}); // never settles, ignores the abort signal
  };
  const started = Date.now();
  const result = await assistantParse("Pay 5k IKEDC electricity meter 1234567890", {
    env: { FORTYTWO_API_KEY: "test-server-key" },
    fetchImpl,
    laserTimeoutMs: 30,
    laserRetryDelayMs: 0
  });
  assert.equal(calls, 2);
  assert.equal(result.source, "local-demo-parser");
  assert.equal(result.reason, "laser-unreachable");
  assert.equal(result.attempts, 2);
  assert.ok(Date.now() - started < 2000, "guard ends each hanging try, server always responds");
});

test("hanging Laser JSON body read is covered by the guard, retry can succeed", async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    if (calls === 1) {
      return { ok: true, status: 200, json: () => new Promise(() => {}) };
    }
    return laserReply(JSON.stringify({
      billType: "Electricity",
      provider: "IKEDC",
      amountNGN: 5000,
      number: "1234567890",
      schoolKind: "",
      schoolName: ""
    }));
  };
  const result = await assistantParse("Pay 5k IKEDC electricity meter 1234567890", {
    env: { FORTYTWO_API_KEY: "test-server-key" },
    fetchImpl,
    laserTimeoutMs: 30,
    laserRetryDelayMs: 0
  });
  assert.equal(calls, 2);
  assert.equal(result.source, "laser-blue-server");
  assert.equal(result.attempts, 2);
});

test("Laser Blue HTTP error does not retry", async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    return { ok: false, status: 503, json: async () => ({}) };
  };
  const result = await assistantParse("Pay 5k IKEDC electricity meter 1234567890", {
    env: { FORTYTWO_API_KEY: "test-server-key" },
    fetchImpl,
    laserRetryDelayMs: 0
  });
  assert.equal(calls, 1);
  assert.equal(result.source, "local-demo-parser");
  assert.equal(result.reason, "laser-http-503");
  assert.equal(result.attempts, 1);
});

test("Laser Blue invalid JSON falls back to demo parser", async () => {
  const fetchImpl = async () => laserReply("Sure, I will pay that bill now.");
  const result = await assistantParse("Pay 5k AEDC electricity meter 1234567890", {
    env: { FORTYTWO_API_KEY: "test-server-key" },
    fetchImpl
  });
  assert.equal(result.source, "local-demo-parser");
  assert.equal(result.reason, "laser-invalid-json");
  assert.equal(result.bill.provider, "AEDC");
  assert.equal(result.bill.amountNGN, 5000);
  assert.equal(result.bill.needsConfirm, true);
});

test("Laser Blue unknown provider falls back, never invents a provider", async () => {
  const fetchImpl = async () => laserReply(JSON.stringify({
    billType: "Electricity",
    provider: "Fake Electric Company",
    amountNGN: 5000,
    number: "1234567890",
    schoolKind: "",
    schoolName: ""
  }));
  const result = await assistantParse("Pay 5k electricity meter 1234567890", {
    env: { FORTYTWO_API_KEY: "test-server-key" },
    fetchImpl
  });
  assert.equal(result.source, "local-demo-parser");
  assert.notEqual(result.bill.provider, "Fake Electric Company");
});

test("no server key: demo parser, no fetch call", async () => {
  let called = false;
  const fetchImpl = async () => { called = true; return laserReply("{}"); };
  const result = await assistantParse("Pay 2000 MTN airtime 08031234567", {
    env: {},
    fetchImpl
  });
  assert.equal(called, false);
  assert.equal(result.source, "local-demo-parser");
  assert.equal(result.laserConfigured, false);
  assert.equal(result.bill.billType, "Airtime");
  assert.equal(result.bill.amountNGN, 2000);
});

test("assistant endpoint over HTTP, merchant confirm still required to pay", async () => {
  const fetchImpl = async () => laserReply(JSON.stringify({
    billType: "Electricity",
    provider: "AEDC",
    amountNGN: 5000,
    number: "1234567890",
    schoolKind: "",
    schoolName: ""
  }));
  const server = createServer({ env: { FORTYTWO_API_KEY: "test-server-key" }, fetchImpl });
  await new Promise((resolve) => server.listen(0, resolve));
  try {
    const port = server.address().port;
    const parseRes = await fetch("http://127.0.0.1:" + port + "/api/assistant/parse", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: "Pay 5k AEDC electricity meter 1234567890" })
    });
    assert.equal(parseRes.status, 200);
    const parsed = await parseRes.json();
    assert.equal(parsed.source, "laser-blue-server");
    assert.equal(parsed.needsConfirm, true);
    const payRes = await fetch("http://127.0.0.1:" + port + "/api/bills/pay", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider: "AEDC", ref: "1234567890", amount: 5000 })
    });
    assert.equal(payRes.status, 400);
    const payBody = await payRes.json();
    assert.match(payBody.error, /confirm/i);
  } finally {
    server.close();
  }
});

test("no Fortytwo key name or key pattern in frontend files", async () => {
  const index = await readFile(new URL("../index.html", import.meta.url), "utf8");
  const app = await readFile(new URL("../app.js", import.meta.url), "utf8");
  for (const text of [index, app]) {
    assert.equal(text.includes("FORTYTWO_API_KEY"), false);
    assert.equal(/sk-ft-/.test(text), false);
    assert.equal(text.includes("api.fortytwo.network"), false);
  }
  assert.equal(/demo parser/i.test(index), false, "static assistant copy does not lead with demo");
  assert.match(app, /Laser Blue server prepared this/);
  assert.match(app, /on-device demo parser prepared this/);
});

test("default Laser Blue server on every device, custom override, clear returns default", async () => {
  const index = await readFile(new URL("../index.html", import.meta.url), "utf8");
  const app = await readFile(new URL("../app.js", import.meta.url), "utf8");
  const url = "https://thiqapay-assistant.onrender.com";
  assert.match(app, new RegExp("DEFAULT_ASSISTANT_SERVER_URL = \"" + url.replaceAll(".", "\\.") + "\""));
  assert.match(index, new RegExp("assistantDefaultServerUrl='" + url.replaceAll(".", "\\.") + "'"));
  assert.doesNotMatch(index, /(?:var|let|const|function)\s+DEFAULT_ASSISTANT_SERVER_URL/, "inline script must not redeclare the app.js const, that SyntaxError kills all navigation");
  assert.match(index, /try\{if\(DEFAULT_ASSISTANT_SERVER_URL\)assistantDefaultServerUrl=DEFAULT_ASSISTANT_SERVER_URL;\}catch\(e\)\{\}/);
  assert.match(app, /saved.*return saved/s);
  assert.match(app, /configured \|\| DEFAULT_ASSISTANT_SERVER_URL/);
  assert.match(index, /isCustom.*localStorage\.setItem\('thiqapay-assistant-server',value\)/s);
  assert.match(index, /else localStorage\.removeItem\('thiqapay-assistant-server'\)/);
  assert.match(index, /localStorage\.getItem\('thiqapay-assistant-server'\)\|\|assistantDefaultServerUrl/);
  assert.match(index, /Laser Blue server connected by default/);
  assert.match(index, /Clear it to return to the default server/);
  assert.equal(index.includes("Demo parser fallback"), false);
  assert.equal(index.includes("No assistant server set"), false);
  assert.equal(app.includes("Laser Blue server is not connected yet"), false);
  const timeout = Number((app.match(/ASSISTANT_FETCH_TIMEOUT_MS = (\d+)/) || [])[1]);
  assert.ok(timeout >= 90000, "frontend timeout is at least 90 seconds");
  assert.ok(timeout >= 150000, "frontend waits for Render wake up plus two 60 second Laser tries");
  assert.match(app, /Preparing with Laser Blue\. Please wait\./);
  assert.match(app, /Waking Laser Blue server\. Free server can take a little while, please wait\./);
  assert.match(app, /Laser Blue is still preparing\. The server retries once if needed, please wait\./);
  assert.match(app, /Laser Blue could not be reached after retrying, so the on-device demo parser prepared this\./);
  assert.match(index, /id="assistant-prepare-btn" onclick="askAssistant\(\)">Prepare bill<\/button>/);
  assert.match(app, /default-laser-server|DEFAULT_ASSISTANT_SERVER_URL/);
  assert.match(index, /default-laser-server-laser-timeout-retry-receive-decrypt-navfix-international-bills-connected-hide-connect-exact-amount-merchant-main-customer-pay-darklog-customer-qr-scan-amount-shown-horizontal-joined-one-app-paste-first-customer-fixall-link-encoding-2026-12-24/);
});
