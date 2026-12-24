// ThiqaPay customer pay link parsing, shared by paste and QR scan.
// Accepts a full merchant pay link, a query string, or a plain
// Request ID. The merchant link and QR carry the amount to pay so
// the customer sees it before paying, for example
// index.html?mode=customer&request=6&reference=THQ-ABC123&amount=3.225806&currency=cUSDCMock&display=5000%20NGN
// Old pay.html links still parse, pay.html redirects into the joined app.
// Anyone with the link or QR can see that amount to pay. The amount
// still stays sealed on chain, public proof is only Paid or Refunded.

function cleanReference(value) {
  const ref = String(value || "").trim().slice(0, 64);
  return /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(ref) ? ref : "";
}

function cleanAmount(value) {
  const amount = String(value || "").trim();
  if (!amount) return "";
  // Positive decimal, maximum 6 decimal places, cUSDCMock precision.
  if (!/^\d+(\.\d{1,6})?$/.test(amount) || Number(amount) <= 0) {
    throw new Error("The amount in this link is not valid. Ask the merchant for a fresh customer pay link or QR code.");
  }
  return amount;
}

function cleanCurrency(value) {
  const currency = String(value || "").trim();
  return currency === "cUSDCMock" ? currency : "cUSDCMock";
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

export function parsePayLink(text) {
  const raw = repairCorruptedCurrency(String(text || "").trim());
  if (!raw) {
    throw new Error("Paste the merchant pay link first, or scan the merchant QR code.");
  }
  // Plain Request ID, typed or scanned on its own. No amount shown,
  // the customer enters the amount the merchant told them.
  if (/^\d+$/.test(raw)) {
    return { requestId: raw, reference: "", amount: "", currency: "cUSDCMock", display: "", hadAmount: false };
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
  const requestId = (params.get("request") || params.get("requestId") || "").trim();
  if (!/^\d+$/.test(requestId)) {
    throw new Error("This link has no valid Request ID. Ask the merchant for a fresh customer pay link or QR code.");
  }
  const amount = cleanAmount(params.get("amount"));
  return {
    requestId,
    reference: cleanReference(params.get("reference") || params.get("ref")),
    amount,
    currency: cleanCurrency(params.get("currency") || params.get("¤cy")),
    display: cleanDisplay(params.get("display")),
    hadAmount: Boolean(amount)
  };
}
