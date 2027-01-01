// Merchant signed ThiqaPay pay links, testnet pilot.
// The merchant wallet signs the exact link fields after creating a
// request. The customer app recovers the signer and compares it
// with the merchant wallet stored on chain for that Request ID.
// Changing request, reference, amount, currency, display or
// merchant in the link breaks the signature. This is a frontend
// integrity check, it does not move funds and needs no redeploy.
// Unsigned legacy links still load, with a clear warning, because
// the on-chain merchant recipient cannot be changed by the link.
export const THIQA_CONTRACT = "0xde701da6fb8cfbca1bd9ac42f49c72050f8a6f32";
export const THIQA_CHAIN_ID = 97;

export function payLinkSignMessage(fields) {
  const f = fields || {};
  return [
    "ThiqaPay signed pay link v1",
    "Chain ID: " + THIQA_CHAIN_ID,
    "Contract: " + THIQA_CONTRACT.toLowerCase(),
    "Request ID: " + String(f.requestId || ""),
    "Reference: " + String(f.reference || ""),
    "Amount: " + String(f.amount || ""),
    "Currency: " + String(f.currency || "cUSDCMock"),
    "Display: " + String(f.display || ""),
    "Merchant: " + String(f.merchant || "").toLowerCase(),
    "This signature only proves the merchant created this pay link. It does not move funds."
  ].join("\n");
}

// verifyMessage is ethers.verifyMessage in the bundles, injected
// here so this module stays light and unit testable.
export function verifyPayLinkSignature(parsed, onchainMerchant, verifyMessage) {
  const link = parsed || {};
  if (!link.signature && !link.merchant) {
    return { signed: false, merchant: String(onchainMerchant || "") };
  }
  if (!link.signature || !link.merchant) {
    throw new Error("This signed pay link is incomplete. Do not pay it. Ask the merchant for a fresh signed customer pay link or QR code.");
  }
  if (String(link.merchant).toLowerCase() !== String(onchainMerchant || "").toLowerCase()) {
    throw new Error("This link merchant wallet does not match the on-chain request merchant. Do not pay it. Ask the merchant for a fresh signed customer pay link or QR code.");
  }
  let recovered = "";
  try {
    recovered = String(verifyMessage(payLinkSignMessage(link), link.signature) || "");
  } catch (e) {
    throw new Error("This link merchant signature could not be verified. Do not pay it. Ask the merchant for a fresh signed customer pay link or QR code.");
  }
  if (recovered.toLowerCase() !== String(onchainMerchant || "").toLowerCase()) {
    throw new Error("This link was changed after the merchant signed it, or it was not signed by the on-chain merchant. Do not pay it. Ask the merchant for a fresh signed customer pay link or QR code.");
  }
  return { signed: true, merchant: recovered };
}

// Dust and wrong amount guard, checked before mint and before pay
// so a tiny or wrong payment cannot consume an open request.
// ExactOnly: entered amount must equal the signed link amount.
// AcceptPartial: partial is allowed by merchant policy, but a
// payment under 1 percent of the link amount is treated as dust
// and blocked in the app. Overpayment is blocked in the app too,
// because the contract would only refund it after escrow.
// With no link amount there is nothing to compare, manual entry
// stays possible for a plain Request ID.
export function validateEnteredAmount(options) {
  const opts = options || {};
  const linkMicro = opts.linkMicro == null ? null : BigInt(opts.linkMicro);
  const enteredMicro = BigInt(opts.enteredMicro);
  const mode = Number(opts.mode);
  if (linkMicro == null || linkMicro <= 0n) return { checked: false };
  if (enteredMicro > linkMicro) {
    throw new Error("Amount is more than the merchant link amount. Overpayment would only refund after escrow, so ThiqaPay blocked it before mint and pay. Use the exact link amount.");
  }
  if (mode !== 1 && enteredMicro !== linkMicro) {
    throw new Error("This merchant chose Exact only. Enter the exact link amount, a different amount would consume the request and refund. ThiqaPay blocked it before mint and pay.");
  }
  if (mode === 1 && enteredMicro * 100n < linkMicro) {
    throw new Error("Amount is under 1 percent of the merchant link amount. Dust payments can consume an open request, so ThiqaPay blocked it before mint and pay. Enter a real partial amount or the exact amount.");
  }
  return { checked: true, partial: enteredMicro < linkMicro };
}
