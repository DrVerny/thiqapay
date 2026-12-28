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
// Demo abuse guards. They are generous for normal merchant use and
// can be tightened in server environment without code changes.
export const ASSISTANT_RATE_LIMIT = 60;
export const ASSISTANT_RATE_WINDOW_MS = 60 * 60 * 1000;
export const ASSISTANT_MAX_CONCURRENT = 3;
export const ASSISTANT_DAILY_LASER_LIMIT = 1000;

export const BILL_TYPES = [
  "Electricity", "Airtime", "Data", "Cable TV", "School fees",
  "Transport", "Shop rent", "Supplier payment"
];

export const INTL_COUNTRIES = {
  "Ghana": "GHS",
  "Kenya": "KES",
  "South Africa": "ZAR",
  "Egypt": "EGP",
  "Morocco": "MAD",
  "Senegal": "XOF",
  "Cameroon": "XAF",
  "Uganda": "UGX",
  "Tanzania": "TZS",
  "Rwanda": "RWF",
  "Zambia": "ZMW",
  "Ethiopia": "ETB",
  "Angola": "AOA",
  "Mozambique": "MZN",
  "Botswana": "BWP",
  "Algeria": "DZD",
  "Tunisia": "TND",
  "Nigeria": "NGN",
  "India": "INR",
  "Pakistan": "PKR",
  "Philippines": "PHP",
  "Malaysia": "MYR",
  "Indonesia": "IDR",
  "Bangladesh": "BDT",
  "Nepal": "NPR",
  "Sri Lanka": "LKR",
  "Vietnam": "VND",
  "Thailand": "THB",
  "Cambodia": "KHR",
  "Japan": "JPY",
  "South Korea": "KRW",
  "China": "CNY",
  "Singapore": "SGD",
  "Kazakhstan": "KZT",
  "Uzbekistan": "UZS",
  "United Arab Emirates": "AED",
  "Saudi Arabia": "SAR",
  "Qatar": "QAR",
  "Kuwait": "KWD",
  "Turkey": "TRY",
  "Jordan": "JOD",
  "Israel": "ILS",
  "Iraq": "IQD",
  "United States": "USD",
  "United Kingdom": "GBP",
  "Spain": "EUR",
  "Italy": "EUR",
  "Germany": "EUR",
  "France": "EUR",
  "Poland": "PLN",
  "Romania": "RON",
  "Ukraine": "UAH",
  "Canada": "CAD",
  "Australia": "AUD",
  "Mexico": "MXN",
  "Brazil": "BRL",
  "Colombia": "COP",
  "Peru": "PEN",
  "Argentina": "ARS",
  "Chile": "CLP",
  "Guatemala": "GTQ",
  "Costa Rica": "CRC",
  "Dominican Republic": "DOP",
  "Paraguay": "PYG",
  "Uruguay": "UYU"
};

export const INTL_CATEGORIES = [
  "Electricity", "Water", "Internet", "Mobile", "Cable TV",
  "Education", "Insurance", "Government fees", "Credit card", "Other"
];

export const INTL_ASSETS = ["USDT", "USDC", "BNB", "BTC", "ETH"];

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
  const regionText = cleanText(raw.region, 30).toLowerCase();
  const region = regionText === "international" ? "international" : "nigeria";
  const amountValue = region === "international"
    ? raw.amount
    : (raw.amountNGN != null ? raw.amountNGN : raw.amount);
  const amount = amountValue == null || amountValue === "" ? null : Number(amountValue);
  if (amount != null && (!Number.isFinite(amount) || amount <= 0 || amount > 100000000)) return null;
  const number = String(raw.reference != null ? raw.reference : (raw.number != null ? raw.number : (raw.ref || "")))
    .replace(/\s/g, "");
  if (number && !/^[A-Za-z0-9][A-Za-z0-9-]{2,39}$/.test(number)) return null;

  if (region === "international") {
    const country = matchEnum(raw.country, Object.keys(INTL_COUNTRIES));
    if (cleanText(raw.country, 80) && !country) return null;
    const category = matchEnum(raw.category || raw.billType || raw.type, INTL_CATEGORIES) || "Other";
    const biller = cleanText(raw.biller || raw.provider, 120);
    if (biller && !/^[\p{L}\p{N} .,'()/-]+$/u.test(biller)) return null;
    const asset = matchEnum(raw.asset || "USDT", INTL_ASSETS);
    if (!asset) return null;
    return {
      region,
      billType: category,
      type: category,
      category,
      country,
      currency: country ? INTL_COUNTRIES[country] : "",
      biller,
      provider: biller,
      amount,
      amountNGN: null,
      asset,
      number,
      ref: number,
      reference: number,
      schoolKind: "",
      schoolName: "",
      needsConfirm: true
    };
  }

  const billType = matchEnum(raw.billType || raw.type, BILL_TYPES);
  if (!billType) return null;
  if (amount != null && amount > 10000000) return null;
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
    region,
    billType,
    type: billType,
    category: billType,
    country: "Nigeria",
    provider,
    biller: provider,
    amountNGN: amount,
    amount,
    currency: "NGN",
    asset: "",
    number,
    ref: number,
    reference: number,
    schoolKind,
    schoolName,
    needsConfirm: true
  };
}

export function parseBillText(text) {
  const raw = String(text || "").trim();
  const lower = raw.toLowerCase();
  const refMatch = raw.match(/\b(?:reference|ref|account|meter|phone|number)\s*(?:is|:)?\s*([A-Za-z0-9][A-Za-z0-9-]{5,})\b/i);
  const longTokens = raw.match(/\b(?=[A-Za-z0-9-]*\d)[A-Za-z0-9-]{6,}\b/g) || [];
  const ref = refMatch ? refMatch[1] : (longTokens.length ? longTokens[longTokens.length - 1] : "");
  const withoutRef = ref ? raw.replace(ref, " ") : raw;
  const amountMatch = withoutRef.replace(/,/g, "").match(/(\d+(?:\.\d+)?)\s*(k)?/i);
  const amount = amountMatch ? Number(amountMatch[1]) * (amountMatch[2] ? 1000 : 1) : null;

  const aliases = {
    "usa": "United States", "u.s.a": "United States", "america": "United States",
    "uk": "United Kingdom", "u.k": "United Kingdom", "britain": "United Kingdom",
    "uae": "United Arab Emirates", "emirates": "United Arab Emirates",
    "korea": "South Korea", "saudi": "Saudi Arabia"
  };
  let country = "";
  const aliasKey = Object.keys(aliases).sort((a, b) => b.length - a.length)
    .find(k => new RegExp("(^|[^a-z])" + k.replace(/\./g, "\\.") + "([^a-z]|$)", "i").test(lower));
  if (aliasKey) country = aliases[aliasKey];
  if (!country) {
    country = Object.keys(INTL_COUNTRIES)
      .sort((a, b) => b.length - a.length)
      .find(name => lower.includes(name.toLowerCase())) || "";
  }
  if (!country) {
    const byCurrency = Object.entries(INTL_COUNTRIES)
      .find(([name, currency]) => currency !== "NGN" && new RegExp("\\b" + currency + "\\b", "i").test(raw));
    if (byCurrency) country = byCurrency[0];
  }
  const international = /\b(international|foreign|abroad|another country|outside nigeria)\b/i.test(raw) ||
    (!!country && country !== "Nigeria");

  if (international) {
    let category = "Other";
    if (/electric|power/.test(lower)) category = "Electricity";
    else if (/water/.test(lower)) category = "Water";
    else if (/internet|broadband|fibre|fiber|wifi/.test(lower)) category = "Internet";
    else if (/mobile|airtime|data|phone bill/.test(lower)) category = "Mobile";
    else if (/dstv|gotv|cable|satellite/.test(lower)) category = "Cable TV";
    else if (/school|university|college|education|tuition/.test(lower)) category = "Education";
    else if (/insurance|health cover/.test(lower)) category = "Insurance";
    else if (/government|tax|council|permit|licen[cs]e/.test(lower)) category = "Government fees";
    else if (/credit card|card bill/.test(lower)) category = "Credit card";
    const assetMatch = raw.match(/\b(?:pay with|using|in)\s+(USDT|USDC|BNB|BTC|ETH)\b/i) ||
      raw.match(/\b(USDT|USDC|BTC|ETH)\b/i);
    return {
      region: "international",
      billType: category,
      type: category,
      category,
      country,
      currency: country ? INTL_COUNTRIES[country] : "",
      biller: "",
      provider: "",
      amount,
      amountNGN: null,
      asset: assetMatch ? assetMatch[1].toUpperCase() : "USDT",
      number: ref,
      ref,
      reference: ref,
      schoolKind: "",
      schoolName: "",
      needsConfirm: true
    };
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
    region: "nigeria",
    billType: type,
    type,
    category: type,
    country: "Nigeria",
    provider: type === "School fees" ? "" : provider,
    biller: type === "School fees" ? "" : provider,
    amountNGN: amount,
    amount,
    currency: "NGN",
    asset: "",
    number: ref,
    ref,
    reference: ref,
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
  "You extract one ThiqaPay merchant bill request. It may be a Nigeria bill or an international bill.",
  "Reply with strict JSON only, no markdown, no explanation.",
  "Schema: {\"region\": \"nigeria\" or \"international\", \"billType\": string, \"provider\": string, \"amountNGN\": number or null, \"amount\": number or null, \"number\": string, \"reference\": string, \"schoolKind\": string, \"schoolName\": string, \"country\": string, \"category\": string, \"biller\": string, \"asset\": string}",
  "Use region international when the user says international, foreign, abroad, another country, outside Nigeria, or names a country other than Nigeria. A bare request like international bills is region international with country empty, category Other, biller empty, amount null, reference empty, asset USDT.",
  "For Nigeria, billType must be one of: " + BILL_TYPES.join(", ") + ". provider must be a short provider name like IKEDC, EKEDP, AEDC, MTN, Airtel, Glo, 9mobile, DSTV, GOtv, or empty string if unknown. amountNGN is the naira amount only and amount equals amountNGN.",
  "For Nigeria School fees, schoolKind must be one of: " + SCHOOL_KINDS.join(", ") + ", and schoolName is the school name as written, provider empty.",
  "For international, country must be one of: " + Object.keys(INTL_COUNTRIES).join(", ") + ", or empty if not named. category and billType must be one of: " + INTL_CATEGORIES.join(", ") + ". biller and provider are the biller name as written or empty. amount is the local currency amount, amountNGN null. asset must be one of: " + INTL_ASSETS.join(", ") + ", default USDT.",
  "A meter, phone, account or billing reference is number and reference, never the amount. 5k means 5000.",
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

function positiveEnvInt(env, name, fallback, maximum) {
  const value = Number(env && env[name]);
  if (!Number.isFinite(value) || value <= 0) return fallback;
  return Math.min(Math.floor(value), maximum);
}

export function createAssistantGuard(options) {
  const env = envOf(options);
  const nowImpl = (options && options.nowImpl) || Date.now;
  const rateLimit = positiveEnvInt(
    env, "ASSISTANT_RATE_LIMIT", ASSISTANT_RATE_LIMIT, 10000
  );
  const rateWindowMs = positiveEnvInt(
    env, "ASSISTANT_RATE_WINDOW_MS", ASSISTANT_RATE_WINDOW_MS, 24 * 60 * 60 * 1000
  );
  const maxConcurrent = positiveEnvInt(
    env, "ASSISTANT_MAX_CONCURRENT", ASSISTANT_MAX_CONCURRENT, 100
  );
  const dailyLaserLimit = positiveEnvInt(
    env, "ASSISTANT_DAILY_LASER_LIMIT", ASSISTANT_DAILY_LASER_LIMIT, 100000
  );
  const hits = new Map();
  let active = 0;
  let laserDay = "";
  let laserCallsToday = 0;

  function acquire(clientKey, spendsLaser, bucket) {
    const now = nowImpl();
    const key = String(bucket || "assistant") + ":" + String(clientKey || "unknown").slice(0, 200);
    const recent = (hits.get(key) || []).filter(function (at) {
      return now - at < rateWindowMs;
    });
    if (recent.length >= rateLimit) {
      hits.set(key, recent);
      return {
        ok: false,
        status: 429,
        retryAfterSeconds: Math.max(1, Math.ceil((recent[0] + rateWindowMs - now) / 1000)),
        error: "Assistant rate limit reached. Please wait and try again."
      };
    }
    if (active >= maxConcurrent) {
      return {
        ok: false,
        status: 429,
        retryAfterSeconds: 5,
        error: "Assistant is busy. Please wait a few seconds and try again."
      };
    }
    const day = new Date(now).toISOString().slice(0, 10);
    if (day !== laserDay) {
      laserDay = day;
      laserCallsToday = 0;
    }
    if (spendsLaser && laserCallsToday >= dailyLaserLimit) {
      return {
        ok: false,
        status: 429,
        retryAfterSeconds: 3600,
        error: "Assistant daily demo limit reached. Please try again tomorrow."
      };
    }
    recent.push(now);
    hits.set(key, recent);
    if (hits.size > 10000) {
      for (const [oldKey, times] of hits) {
        if (!times.length || now - times[times.length - 1] >= rateWindowMs) {
          hits.delete(oldKey);
        }
        if (hits.size <= 10000) break;
      }
    }
    active += 1;
    if (spendsLaser) laserCallsToday += 1;
    let released = false;
    return {
      ok: true,
      release() {
        if (released) return;
        released = true;
        active = Math.max(0, active - 1);
      }
    };
  }

  return {
    acquire,
    snapshot() {
      return { active, laserDay, laserCallsToday, rateLimit, maxConcurrent, dailyLaserLimit };
    }
  };
}

function clientKey(req) {
  const forwarded = String((req.headers && req.headers["x-forwarded-for"]) || "")
    .split(",")[0].trim();
  return forwarded || (req.socket && req.socket.remoteAddress) || "unknown";
}

async function vtpassPost(path, body, options) {
  const env = envOf(options);
  const fetchImpl = (options && options.fetchImpl) || fetch;
  const base = env.VTPASS_BASE_URL || "https://sandbox.vtpass.com/api";
  if (!env.VTPASS_API_KEY || !env.VTPASS_SECRET_KEY) {
    return { mock: true, message: "VTpass keys not set on server. Sandbox account first, then set keys in server environment only." };
  }
  if (String(env.ALLOW_LIVE_VTPASS || "").toLowerCase() !== "true") {
    return {
      mock: true,
      liveDisabled: true,
      message: "VTpass live calls are disabled. Merchant authorization, payment binding, limits, idempotency and reconciliation must be built before ALLOW_LIVE_VTPASS is enabled."
    };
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

function send(req, res, code, body, options, extraHeaders) {
  const env = envOf(options);
  const allowed = env.ALLOWED_ORIGIN || "https://drverny.github.io";
  res.writeHead(code, {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": allowed,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    ...(extraHeaders || {})
  });
  res.end(JSON.stringify(body));
}

export function createServer(options) {
  const env = envOf(options);
  const guard = (options && options.assistantGuard) || createAssistantGuard(options);
  return http.createServer(async function (req, res) {
    try {
      const url = new URL(req.url, "http://localhost");
      if (req.method === "OPTIONS") return send(req, res, 204, {}, options);
      if (req.method === "GET" && url.pathname === "/health") {
        return send(req, res, 200, {
          ok: true,
          vtpass: env.VTPASS_API_KEY
            ? (String(env.ALLOW_LIVE_VTPASS || "").toLowerCase() === "true"
              ? "keys set, live enabled"
              : "keys set, live disabled")
            : "mock, no keys",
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
        const lease = guard.acquire(clientKey(req), Boolean(env.FORTYTWO_API_KEY));
        if (!lease.ok) {
          return send(req, res, lease.status, { error: lease.error }, options, {
            "Retry-After": String(lease.retryAfterSeconds)
          });
        }
        try {
          return send(req, res, 200, await assistantParse(text, options), options);
        } finally {
          lease.release();
        }
      }
      if (req.method === "POST" && url.pathname === "/api/bills/verify") {
        const lease = guard.acquire(clientKey(req), false, "bills");
        if (!lease.ok) {
          return send(req, res, lease.status, { error: lease.error }, options, {
            "Retry-After": String(lease.retryAfterSeconds)
          });
        }
        try {
          const serviceID = body.serviceID || KNOWN_SERVICES[String(body.provider || "").toUpperCase()];
          if (!serviceID || !body.ref) return send(req, res, 400, { error: "serviceID and ref required. Use serviceID from VTpass docs for this provider." }, options);
          const payload = { billersCode: String(body.ref), serviceID };
          if (body.meterType) payload.type = body.meterType;
          return send(req, res, 200, await vtpassPost("/merchant-verify", payload, options), options);
        } finally {
          lease.release();
        }
      }
      if (req.method === "POST" && url.pathname === "/api/bills/pay") {
        const lease = guard.acquire(clientKey(req), false, "bills");
        if (!lease.ok) {
          return send(req, res, lease.status, { error: lease.error }, options, {
            "Retry-After": String(lease.retryAfterSeconds)
          });
        }
        try {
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
        } finally {
          lease.release();
        }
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
