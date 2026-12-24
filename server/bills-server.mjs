// ThiqaPay bills server. Keys stay here, never in the frontend.
// VTpass pays the bill in naira. Fortytwo Laser Blue only understands
// the request and prepares the form. It never pays anything.
// Without keys this server runs in mock mode and moves no money.
import http from "node:http";
import { pathToFileURL } from "node:url";

export const LASER_MODEL = "fortytwo/laser-blue";
export const FORTYTWO_DEFAULT_BASE = "https://api.fortytwo.network/v1";
export const LASER_TIMEOUT_MS = 60000;
export const LASER_MAX_ATTEMPTS = 2;
export const LASER_RETRY_DELAY_MS = 1000;
// Bill extraction is a short JSON task, not a reasoning task. Fortytwo
// defaults reasoning_effort to medium and max tokens to the model max,
// which can make Laser Blue think for a very long time. Turn reasoning
// off and cap the reply so the answer comes back fast.
export const LASER_REASONING_EFFORT = "none";
export const LASER_MAX_TOKENS = 200;

export const BILL_TYPES = [
  "Electricity", "Airtime", "Data", "Cable TV", "School fees",
  "Transport", "Shop rent", "Supplier payment"
];

export const SCHOOL_KINDS = [
  "University", "Polytechnic", "College", "Secondary school", "Primary school"
];

// Canonical provider names the frontend provider lists can match.
// School names are checked again in the frontend against its full
// university, polytechnic and college lists before merchant confirm.
export const PROVIDERS_BY_TYPE = {
  "Electricity": ["IKEDC", "EKEDP", "AEDC", "IBEDC", "PHED", "EEDC", "KEDCO", "JED", "BEDC", "YEDC", "KAEDCO", "Other"],
  "Airtime": ["MTN", "Airtel", "Glo", "9mobile", "Other"],
  "Data": ["MTN Data", "Airtel Data", "Glo Data", "9mobile Data", "Spectranet", "Smile", "Other"],
  "Cable TV": ["DSTV", "GOtv", "Startimes", "Showmax", "Other"],
  "School fees": ["Other"],
  "Transport": ["Bus", "Train", "Ride", "Fuel", "Other"],
  "Shop rent": ["Landlord", "Estate agent", "Other"],
  "Supplier payment": ["Supplier", "Wholesaler", "Manufacturer", "Other"]
};

const PROVIDER_ALIASES = {
  "EKEDC": "EKEDP",
  "EKO ELECTRIC": "EKEDP",
  "IKEJA ELECTRIC": "IKEDC",
  "ABUJA ELECTRIC": "AEDC",
  "IBADAN ELECTRIC": "IBEDC",
  "PORT HARCOURT ELECTRIC": "PHED",
  "ENUGU ELECTRIC": "EEDC",
  "KANO ELECTRIC": "KEDCO",
  "JOS ELECTRIC": "JED",
  "BENIN ELECTRIC": "BEDC",
  "YOLA ELECTRIC": "YEDC",
  "KADUNA ELECTRIC": "KAEDCO",
  "DSTV": "DSTV",
  "D-STV": "DSTV"
};

// Only service IDs verified in VTpass public docs are mapped here.
// For any other provider, pass serviceID from the VTpass docs or dashboard.
const KNOWN_SERVICES = {
  AEDC: "abuja-electric",
  EEDC: "enugu-electric",
  PHED: "portharcourt-electric"
};

function envOf(options) {
  return (options && options.env) || process.env;
}

function cleanText(value, max) {
  return String(value == null ? "" : value).replace(/\s+/g, " ").trim().slice(0, max || 120);
}

function matchEnum(value, list) {
  const wanted = cleanText(value, 60).toLowerCase();
  return list.find(function (item) { return item.toLowerCase() === wanted; }) || "";
}

export function normalizeProvider(billType, value) {
  let provider = cleanText(value, 60);
  if (!provider) return "";
  const alias = PROVIDER_ALIASES[provider.toUpperCase()];
  if (alias) provider = alias;
  // Full frontend labels look like "IKEDC - Ikeja Electric".
  const head = provider.split(" - ")[0].trim();
  const list = PROVIDERS_BY_TYPE[billType] || [];
  return matchEnum(provider, list) || matchEnum(head, list) || "";
}

export function validateBill(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const billType = matchEnum(raw.billType || raw.type, BILL_TYPES);
  if (!billType) return null;
  const amountValue = raw.amountNGN != null ? raw.amountNGN : raw.amount;
  const amountNGN = amountValue == null || amountValue === "" ? null : Number(amountValue);
  if (amountNGN != null && (!Number.isFinite(amountNGN) || amountNGN <= 0 || amountNGN > 10000000)) return null;
  const number = String(raw.number != null ? raw.number : (raw.ref || "")).replace(/[\s-]/g, "");
  if (number && !/^\+?\d{6,20}$/.test(number)) return null;
  let schoolKind = "";
  let schoolName = "";
  let provider = "";
  if (billType === "School fees") {
    schoolKind = matchEnum(raw.schoolKind, SCHOOL_KINDS) || "University";
    schoolName = cleanText(raw.schoolName || raw.provider, 120);
    if (schoolName && !/^[\p{L}\p{N} .,'()/-]+$/u.test(schoolName)) return null;
    provider = schoolName;
  } else {
    provider = normalizeProvider(billType, raw.provider);
    if (cleanText(raw.provider, 60) && !provider) return null;
  }
  return {
    billType,
    type: billType,
    provider,
    amountNGN,
    amount: amountNGN,
    currency: "NGN",
    number,
    ref: number,
    schoolKind,
    schoolName,
    needsConfirm: true
  };
}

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
  else if (lower.includes("school") || lower.includes("university") || lower.includes("polytechnic") || lower.includes("college")) type = "School fees";
  else if (lower.includes("rent")) type = "Shop rent";
  else if (lower.includes("transport")) type = "Transport";
  else if (lower.includes("supplier")) type = "Supplier payment";
  const providers = ["IKEDC", "EKEDP", "EKEDC", "AEDC", "IBEDC", "PHED", "EEDC", "KEDCO", "JED", "BEDC", "YEDC", "KAEDCO", "MTN", "Airtel", "Glo", "9mobile", "DSTV", "GOtv", "Startimes", "Showmax"];
  const found = providers.find(function (p) { return lower.includes(p.toLowerCase()); }) || "";
  const provider = found ? normalizeProvider(type, found) : "";
  let schoolKind = "";
  if (type === "School fees") {
    schoolKind = "University";
    if (lower.includes("polytechnic") || lower.includes("poly")) schoolKind = "Polytechnic";
    else if (lower.includes("college")) schoolKind = "College";
    else if (lower.includes("secondary")) schoolKind = "Secondary school";
    else if (lower.includes("primary")) schoolKind = "Primary school";
  }
  return {
    billType: type,
    type,
    provider: type === "School fees" ? "" : provider,
    amountNGN: amount,
    amount,
    currency: "NGN",
    number: ref,
    ref,
    schoolKind,
    schoolName: "",
    needsConfirm: true
  };
}

function laserEndpoint(env) {
  let base = String(env.FORTYTWO_BASE_URL || FORTYTWO_DEFAULT_BASE).replace(/\/$/, "");
  if (base.endsWith("/chat/completions")) return base;
  return base + "/chat/completions";
}

const LASER_SYSTEM = [
  "You extract one Nigerian merchant bill request for ThiqaPay.",
  "Reply with strict JSON only, no markdown, no explanation.",
  "Schema: {\"billType\": string, \"provider\": string, \"amountNGN\": number or null, \"number\": string, \"schoolKind\": string, \"schoolName\": string}",
  "billType must be one of: " + BILL_TYPES.join(", ") + ".",
  "provider must be a short provider name like IKEDC, EKEDP, AEDC, MTN, Airtel, Glo, 9mobile, DSTV, GOtv, or empty string if unknown.",
  "For School fees, schoolKind must be one of: " + SCHOOL_KINDS.join(", ") + ", and schoolName is the school name as written, provider empty.",
  "amountNGN is the naira amount only. A meter, phone or account number is number, never the amount. 5k means 5000.",
  "Never pay anything. The merchant confirms the prepared form before any payment."
].join(" ");

export async function assistantParse(text, options) {
  const env = envOf(options);
  const fetchImpl = (options && options.fetchImpl) || fetch;
  const local = parseBillText(text);
  const apiKey = env.FORTYTWO_API_KEY || "";
  if (!apiKey) {
    return { source: "local-demo-parser", laserConfigured: false, reason: "no-server-key", bill: local, needsConfirm: true };
  }
  const model = env.FORTYTWO_MODEL || LASER_MODEL;
  const requestedTimeout = Number(options && options.laserTimeoutMs);
  const timeoutMs = Number.isFinite(requestedTimeout) && requestedTimeout > 0
    ? requestedTimeout : LASER_TIMEOUT_MS;
  const requestedDelay = Number(options && options.laserRetryDelayMs);
  const retryDelayMs = Number.isFinite(requestedDelay) && requestedDelay >= 0
    ? requestedDelay : LASER_RETRY_DELAY_MS;
  let res = null;
  let data = null;
  let attempts = 0;
  // Laser Blue can be slow to answer. Give each try a full 60 seconds and
  // retry once only when the request times out or cannot be reached. The
  // demo parser below is used only after that real failure.
  // The guard timer races the whole try, fetch plus reading the JSON body,
  // and is only cleared after both finish. Even if the fetch or the body
  // read ignores the abort signal and hangs, the guard still ends the try,
  // so this function always answers: Laser Blue, or demo after both tries.
  for (let attempt = 1; attempt <= LASER_MAX_ATTEMPTS; attempt += 1) {
    attempts = attempt;
    res = null;
    data = null;
    const controller = new AbortController();
    let timer = null;
    const guard = new Promise(function (resolve, reject) {
      timer = setTimeout(function () {
        controller.abort();
        const error = new Error("Laser Blue try timed out");
        error.name = "AbortError";
        reject(error);
      }, timeoutMs);
    });
    const work = (async function () {
      const attemptRes = await fetchImpl(laserEndpoint(env), {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + apiKey },
        signal: controller.signal,
        body: JSON.stringify({
          model,
          temperature: 0,
          reasoning_effort: LASER_REASONING_EFFORT,
          max_tokens: LASER_MAX_TOKENS,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: LASER_SYSTEM },
            { role: "user", content: cleanText(text, 500) }
          ]
        })
      });
      let attemptData = null;
      if (attemptRes && attemptRes.ok) {
        attemptData = await attemptRes.json().catch(function (e) {
          if (controller.signal.aborted) throw e;
          return null;
        });
      }
      return { res: attemptRes, data: attemptData };
    })();
    // If the guard wins, the hanging work may reject later. Swallow that
    // late rejection so it never crashes the server.
    work.catch(function () {});
    try {
      const outcome = await Promise.race([work, guard]);
      res = outcome.res;
      data = outcome.data;
      break;
    } catch (e) {
      if (attempt >= LASER_MAX_ATTEMPTS) {
        return {
          source: "local-demo-parser",
          laserConfigured: true,
          reason: "laser-unreachable",
          attempts,
          bill: local,
          needsConfirm: true
        };
      }
      if (retryDelayMs > 0) {
        await new Promise(function (resolve) { setTimeout(resolve, retryDelayMs); });
      }
    } finally {
      clearTimeout(timer);
    }
  }
  if (!res || !res.ok) {
    return {
      source: "local-demo-parser",
      laserConfigured: true,
      reason: "laser-http-" + (res ? res.status : "error"),
      attempts,
      bill: local,
      needsConfirm: true
    };
  }
  const content = data && data.choices && data.choices[0] && data.choices[0].message
    ? data.choices[0].message.content : "";
  let parsed = null;
  try {
    parsed = JSON.parse(String(content || "").trim());
  } catch (e) {
    parsed = null;
  }
  const bill = parsed ? validateBill(parsed) : null;
  if (!bill) {
    return { source: "local-demo-parser", laserConfigured: true, reason: "laser-invalid-json", attempts, bill: local, needsConfirm: true };
  }
  return { source: "laser-blue-server", model, laserConfigured: true, attempts, bill, needsConfirm: true };
}

async function vtpassPost(path, body, options) {
  const env = envOf(options);
  const fetchImpl = (options && options.fetchImpl) || fetch;
  const base = env.VTPASS_BASE_URL || "https://sandbox.vtpass.com/api";
  if (!env.VTPASS_API_KEY || !env.VTPASS_SECRET_KEY) {
    return { mock: true, message: "VTpass keys not set on server. Sandbox account first, then set keys in server environment only." };
  }
  const res = await fetchImpl(base + path, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "api-key": env.VTPASS_API_KEY,
      "secret-key": env.VTPASS_SECRET_KEY
    },
    body: JSON.stringify(body)
  });
  const data = await res.json().catch(function () { return {}; });
  return { status: res.status, data };
}

function send(req, res, code, body, options) {
  const env = envOf(options);
  const allowed = env.ALLOWED_ORIGIN || "https://drverny.github.io";
  res.writeHead(code, {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": allowed,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type"
  });
  res.end(JSON.stringify(body));
}

export function createServer(options) {
  const env = envOf(options);
  return http.createServer(async function (req, res) {
    try {
      const url = new URL(req.url, "http://localhost");
      if (req.method === "OPTIONS") return send(req, res, 204, {}, options);
      if (req.method === "GET" && url.pathname === "/health") {
        return send(req, res, 200, {
          ok: true,
          vtpass: env.VTPASS_API_KEY ? "keys set" : "mock, no keys",
          assistant: env.FORTYTWO_API_KEY ? "Laser Blue server key set" : "local demo parser, no server key",
          model: env.FORTYTWO_MODEL || LASER_MODEL
        }, options);
      }
      let body = {};
      if (req.method === "POST") {
        const chunks = [];
        let size = 0;
        for await (const chunk of req) {
          size += chunk.length;
          if (size > 65536) return send(req, res, 413, { error: "Request too large." }, options);
          chunks.push(chunk);
        }
        body = JSON.parse(Buffer.concat(chunks).toString() || "{}");
      }
      if (req.method === "POST" && url.pathname === "/api/assistant/parse") {
        const text = cleanText(body.text, 500);
        if (!text) return send(req, res, 400, { error: "text required." }, options);
        return send(req, res, 200, await assistantParse(text, options), options);
      }
      if (req.method === "POST" && url.pathname === "/api/bills/verify") {
        const serviceID = body.serviceID || KNOWN_SERVICES[String(body.provider || "").toUpperCase()];
        if (!serviceID || !body.ref) return send(req, res, 400, { error: "serviceID and ref required. Use serviceID from VTpass docs for this provider." }, options);
        const payload = { billersCode: String(body.ref), serviceID };
        if (body.meterType) payload.type = body.meterType;
        return send(req, res, 200, await vtpassPost("/merchant-verify", payload, options), options);
      }
      if (req.method === "POST" && url.pathname === "/api/bills/pay") {
        if (body.confirm !== true) return send(req, res, 400, { error: "Merchant confirm required before payment." }, options);
        const serviceID = body.serviceID || KNOWN_SERVICES[String(body.provider || "").toUpperCase()];
        if (!serviceID || !body.ref || !Number(body.amount)) {
          return send(req, res, 400, { error: "serviceID, ref and naira amount required." }, options);
        }
        const payload = {
          request_id: body.requestId || ("thiqa-" + Date.now()),
          serviceID,
          billersCode: String(body.ref),
          amount: Number(body.amount)
        };
        if (body.variationCode) payload.variation_code = body.variationCode;
        if (body.phone) payload.phone = String(body.phone);
        return send(req, res, 200, await vtpassPost("/pay", payload, options), options);
      }
      return send(req, res, 404, { error: "Not found" }, options);
    } catch (e) {
      return send(req, res, 500, { error: String(e && e.message || e) }, options);
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT || 8787);
  createServer().listen(port, function () {
    console.log("ThiqaPay bills server on http://localhost:" + port + " mock until keys are set in server environment");
  });
}
