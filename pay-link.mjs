// ThiqaPay customer pay link parsing, shared by paste and QR scan.
// Accepts a full merchant pay link, a query string, or a plain
// Request ID. The amount is never taken from a link or QR code:
// any amount parameter is flagged so the screen can say it was
// ignored, and it is never returned or used.

function cleanReference(value) {
  const ref = String(value || "").trim().slice(0, 64);
  return /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(ref) ? ref : "";
}

export function parsePayLink(text) {
  const raw = String(text || "").trim();
  if (!raw) {
    throw new Error("Paste the merchant pay link first, or scan the merchant QR code.");
  }
  // Plain Request ID, typed or scanned on its own.
  if (/^\d+$/.test(raw)) {
    return { requestId: raw, reference: "", hadAmount: false };
  }
  let params = null;
  try {
    params = new URL(raw).searchParams;
  } catch (e) {
    // Relative link or bare query string, for example
    // pay.html?request=6&reference=THQ-ABC123 or request=6.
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
  return {
    requestId,
    reference: cleanReference(params.get("reference") || params.get("ref")),
    hadAmount: params.has("amount")
  };
}
