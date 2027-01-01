// ThiqaPay customer pay link parsing, shared by paste and QR scan.
// Accepts a full merchant pay link, a query string, or a plain
// Request ID. The merchant link and QR carry the amount to pay so
// the customer sees it before paying, for example
// index.html?mode=customer&request=6&reference=THQ-ABC123&amount=3.225806&currency=cUSDCMock&display=5000%20NGN
// Old pay.html links still parse, pay.html redirects into the joined app.
// Anyone with the link or QR can see that amount to pay. The amount
// still stays sealed on chain, public proof is only Paid or Refunded.

const MAX_SEALED_MICRO = 100000000000n; // 100,000 cUSDCMock pilot limit

function cleanReference(value) {
  const ref = String(value || "").trim().slice(0, 64);
  return /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(ref) ? ref : "";
}

function cleanAmount(value) {
  const amount = String(value || "").trim();
  if (!amount) return "";
  // Exact decimal string, maximum 6 decimal places and the same
  // 100,000 cUSDCMock cap as merchant Receive and customer mint.
  if (!/^\d{1,6}(\.\d{1,6})?$/.test(amount)) {
    throw new Error("The amount in this link is not valid. Ask the merchant for a fresh customer pay link or QR code.");
  }
  const parts = amount.split(".");
  const micro = BigInt(parts[0]) * 1000000n +
    BigInt((parts[1] || "").padEnd(6, "0") || "0");
  if (micro <= 0n || micro > MAX_SEALED_MICRO) {
    throw new Error("The amount in this link is not valid. Ask the merchant for a fresh customer pay link or QR code.");
  }
  return amount;
}

function cleanCurrency(value) {
  if (value == null) return "cUSDCMock";
  const currency = String(value).trim();
  if (currency !== "cUSDCMock") {
    throw new Error("This link uses an unknown settlement currency. Do not pay it. Ask the merchant for a fresh customer pay link or QR code.");
  }
  return currency;
}

function cleanDisplay(value) {
  const display = String(value || "").trim().slice(0, 32);
  return /^[A-Za-z0-9][A-Za-z0-9 .,_-]*$/.test(display) ? display : "";
}

// Links copied from a page that put the URL in HTML text without
// escaping came out corrupted: &currency was read as the &curren
// entity plus cy, giving amount=3.225806¤cy=cUSDCMock. Repair that
// exact corruption so old copied links still load, amount and
// display intact, currency back to cUSDCMock.
function repairCorruptedCurrency(text) {
  return String(text)
    .replace(/¤cy=/g, "&currency=")
    .replace(/&curren;?cy=/g, "&currency=")
    .replace(/%C2%A4cy=/gi, "&currency=");
}

function singleParam(params, names, label) {
  const values = [];
  for (const name of names) values.push(...params.getAll(name));
  if (values.length > 1) {
    throw new Error("This link repeats the " + label + ". Do not pay it. Ask the merchant for a fresh customer pay link or QR code.");
  }
  return values.length ? values[0] : null;
}

export function parsePayLink(text) {
  const raw = repairCorruptedCurrency(String(text || "").trim());
  if (!raw) {
    throw new Error("Paste the merchant pay link first, or scan the merchant QR code.");
  }
  // Plain Request ID, typed or scanned on its own. No amount shown,
  // the customer enters the amount the merchant told them.
  if (/^\d+$/.test(raw)) {
    if (raw.length > 20) {
      throw new Error("This Request ID is not valid. Ask the merchant for a fresh customer pay link or QR code.");
    }
    return { requestId: raw, reference: "", amount: "", currency: "cUSDCMock", display: "", hadAmount: false, merchant: "", signature: "" };
  }
  let params = null;
  try {
    params = new URL(raw).searchParams;
  } catch (e) {
    // Relative link or bare query string, for example
    // index.html?mode=customer&request=6&amount=3.225806, old pay.html links, or request=6.
    const qIndex = raw.indexOf("?");
    const query = qIndex >= 0 ? raw.slice(qIndex + 1) : raw;
    if (query.includes("=")) params = new URLSearchParams(query.split("#")[0]);
  }
  if (!params) {
    throw new Error("That does not look like a ThiqaPay pay link. Paste the full merchant link, or type the Request ID number only.");
  }
  singleParam(params, ["mode"], "mode");
  const requestId = String(singleParam(params, ["request", "requestId"], "Request ID") || "").trim();
  if (!/^\d{1,20}$/.test(requestId)) {
    throw new Error("This link has no valid Request ID. Ask the merchant for a fresh customer pay link or QR code.");
  }
  const amount = cleanAmount(singleParam(params, ["amount"], "amount"));
  const merchant = String(singleParam(params, ["merchant"], "merchant wallet") || "").trim();
  const signature = String(singleParam(params, ["sig"], "merchant signature") || "").trim();
  if (Boolean(merchant) !== Boolean(signature)) {
    throw new Error("This signed pay link is incomplete. Do not pay it. Ask the merchant for a fresh signed customer pay link or QR code.");
  }
  if (merchant && !/^0x[0-9a-fA-F]{40}$/.test(merchant)) {
    throw new Error("This link merchant wallet is not valid. Do not pay it. Ask the merchant for a fresh signed customer pay link or QR code.");
  }
  if (signature && !/^0x[0-9a-fA-F]{130}$/.test(signature)) {
    throw new Error("This link merchant signature is not valid. Do not pay it. Ask the merchant for a fresh signed customer pay link or QR code.");
  }
  if (signature && !amount) {
    throw new Error("This signed pay link has no amount. Do not pay it. Ask the merchant for a fresh signed customer pay link or QR code.");
  }
  return {
    requestId,
    reference: cleanReference(singleParam(params, ["reference", "ref"], "reference")),
    amount,
    currency: cleanCurrency(singleParam(params, ["currency", "¤cy"], "currency")),
    display: cleanDisplay(singleParam(params, ["display"], "display amount")),
    hadAmount: Boolean(amount),
    merchant,
    signature
  };
}
