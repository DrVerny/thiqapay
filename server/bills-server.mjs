// ThiqaPay bills server. Keys stay here, never in the frontend.
// VTpass pays the bill in naira. Fortytwo only understands the request.
// Without keys this server runs in mock mode and moves no money.
import http from "node:http";
import { pathToFileURL } from "node:url";

const VTPASS_BASE = process.env.VTPASS_BASE_URL || "https://sandbox.vtpass.com/api";
const VTPASS_API_KEY = process.env.VTPASS_API_KEY || "";
const VTPASS_PUBLIC_KEY = process.env.VTPASS_PUBLIC_KEY || "";
const VTPASS_SECRET_KEY = process.env.VTPASS_SECRET_KEY || "";
const FORTYTWO_BASE = process.env.FORTYTWO_BASE_URL || "";
const FORTYTWO_API_KEY = process.env.FORTYTWO_API_KEY || "";
const FORTYTWO_MODEL = process.env.FORTYTWO_MODEL || "Qwen3.8-27B";

// Only service IDs verified in VTpass public docs are mapped here.
// For any other provider, pass serviceID from the VTpass docs or dashboard.
const KNOWN_SERVICES = {
  AEDC: "abuja-electric",
  EEDC: "enugu-electric",
  PHED: "portharcourt-electric"
};

export function parseBillText(text) {
  const raw = String(text || "").trim();
  const lower = raw.toLowerCase();
  const refs = raw.match(/\d{6,}/g) || [];
  const ref = refs.length ? refs[refs.length - 1] : "";
  // Remove the meter or phone number first, so it is never read as amount.
  const withoutRef = ref ? raw.replace(ref, " ") : raw;
  const amountMatch = withoutRef.replace(/,/g, "").match(/(\d+(?:\.\d+)?)\s*(k)?/i);
  let amount = null;
  if (amountMatch) {
    amount = Number(amountMatch[1]) * (amountMatch[2] ? 1000 : 1);
  }
  let type = "Electricity";
  if (lower.includes("airtime")) type = "Airtime";
  else if (lower.includes("data")) type = "Data";
  else if (lower.includes("dstv") || lower.includes("gotv") || lower.includes("cable")) type = "Cable TV";
  else if (lower.includes("school")) type = "School fees";
  else if (lower.includes("rent")) type = "Shop rent";
  else if (lower.includes("transport")) type = "Transport";
  else if (lower.includes("supplier")) type = "Supplier payment";
  const providers = ["IKEDC", "EKEDC", "AEDC", "EEDC", "PHED", "MTN", "Airtel", "Glo", "9mobile", "DStv", "GOtv", "Startimes"];
  const provider = providers.find(function (p) { return lower.includes(p.toLowerCase()); }) || "";
  return { type, provider, amount, currency: "NGN", ref, needsConfirm: true };
}

async function vtpassPost(path, body) {
  if (!VTPASS_API_KEY || !VTPASS_SECRET_KEY) {
    return { mock: true, message: "VTpass keys not set on server. Sandbox account first, then set keys in server environment only." };
  }
  const res = await fetch(VTPASS_BASE + path, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "api-key": VTPASS_API_KEY,
      "secret-key": VTPASS_SECRET_KEY
    },
    body: JSON.stringify(body)
  });
  const data = await res.json().catch(function () { return {}; });
  return { status: res.status, data };
}

async function assistantParse(text) {
  const local = parseBillText(text);
  if (!FORTYTWO_BASE || !FORTYTWO_API_KEY) {
    return { source: "local-demo-parser", bill: local };
  }
  // OpenAI-compatible chat call. Base URL comes from Fortytwo account docs,
  // set in server environment. Merchant still confirms before any payment.
  const res = await fetch(FORTYTWO_BASE.replace(/\/$/, "") + "/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + FORTYTWO_API_KEY },
    body: JSON.stringify({
      model: FORTYTWO_MODEL,
      messages: [
        { role: "system", content: "Extract one Nigerian bill request as JSON only with type, provider, amount, currency NGN, ref. Never pay anything." },
        { role: "user", content: String(text || "") }
      ]
    })
  });
  const data = await res.json().catch(function () { return {}; });
  return { source: "fortytwo", status: res.status, raw: data, fallback: local, needsConfirm: true };
}

function send(res, code, body) {
  res.writeHead(code, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

export function createServer() {
  return http.createServer(async function (req, res) {
    try {
      const url = new URL(req.url, "http://localhost");
      if (req.method === "GET" && url.pathname === "/health") {
        return send(res, 200, {
          ok: true,
          vtpass: VTPASS_API_KEY ? "keys set, base " + VTPASS_BASE : "mock, no keys",
          fortytwo: FORTYTWO_API_KEY ? "key set" : "local parser"
        });
      }
      let body = {};
      if (req.method === "POST") {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        body = JSON.parse(Buffer.concat(chunks).toString() || "{}");
      }
      if (req.method === "POST" && url.pathname === "/api/assistant/parse") {
        return send(res, 200, await assistantParse(body.text));
      }
      if (req.method === "POST" && url.pathname === "/api/bills/verify") {
        const serviceID = body.serviceID || KNOWN_SERVICES[String(body.provider || "").toUpperCase()];
        if (!serviceID || !body.ref) return send(res, 400, { error: "serviceID and ref required. Use serviceID from VTpass docs for this provider." });
        const payload = { billersCode: String(body.ref), serviceID };
        if (body.meterType) payload.type = body.meterType;
        return send(res, 200, await vtpassPost("/merchant-verify", payload));
      }
      if (req.method === "POST" && url.pathname === "/api/bills/pay") {
        if (body.confirm !== true) return send(res, 400, { error: "Merchant confirm required before payment." });
        const serviceID = body.serviceID || KNOWN_SERVICES[String(body.provider || "").toUpperCase()];
        if (!serviceID || !body.ref || !Number(body.amount)) {
          return send(res, 400, { error: "serviceID, ref and naira amount required." });
        }
        const payload = {
          request_id: body.requestId || ("thiqa-" + Date.now()),
          serviceID,
          billersCode: String(body.ref),
          amount: Number(body.amount)
        };
        if (body.variationCode) payload.variation_code = body.variationCode;
        if (body.phone) payload.phone = String(body.phone);
        return send(res, 200, await vtpassPost("/pay", payload));
      }
      return send(res, 404, { error: "Not found" });
    } catch (e) {
      return send(res, 500, { error: String(e && e.message || e) });
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT || 8787);
  createServer().listen(port, function () {
    console.log("ThiqaPay bills server on http://localhost:" + port + " mock until keys are set");
  });
}
