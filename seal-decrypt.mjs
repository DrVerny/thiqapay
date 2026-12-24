// Helpers for decrypting merchant sealed takings on the seal page.
// Takings are cUSDCMock micro units, 6 decimals. The decrypted value is
// shown only on screen and kept in sessionStorage for this tab session,
// never in localStorage.

export const ZERO_HANDLE = "0x" + "0".repeat(64);

export function isZeroHandle(handle) {
  if (!handle) return true;
  const h = String(handle).toLowerCase();
  return h === ZERO_HANDLE || h === "0x" || /^0x0+$/.test(h);
}

export function formatTakings(micro) {
  let value;
  try { value = BigInt(micro); } catch (e) { value = 0n; }
  const negative = value < 0n;
  if (negative) value = -value;
  const whole = (value / 1000000n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  let frac = (value % 1000000n).toString().padStart(6, "0").replace(/0+$/, "");
  if (frac.length < 2) frac = frac.padEnd(2, "0");
  return (negative ? "-" : "") + whole + "." + frac;
}

export function friendlyDecryptError(e) {
  const msg = String((e && (e.shortMessage || e.message)) || e || "");
  if (e && e.code === 4001) {
    return "You declined the wallet decrypt signature. Tap Decrypt my balance again and sign to see your sealed takings. Nothing moved.";
  }
  if (/not entitled|acl|not allowed|permission/i.test(msg)) {
    return "This wallet is not allowed to decrypt these takings. Connect the merchant account that received the Paid payment, sign in, then tap Decrypt my balance again.";
  }
  if (/not ready|timed out|timeout|503|gateway|relayer/i.test(msg)) {
    return "Zama gateway is still preparing. Wait 1 minute, then tap Decrypt my balance again. Your takings stay sealed and safe.";
  }
  if (/install a wallet|no wallet|window\.ethereum/i.test(msg)) {
    return "Open this page in your wallet app browser, or connect your wallet on PC, then decrypt there.";
  }
  return "Decrypt did not finish: " + (msg || "unknown error") + ". Tap Decrypt my balance to retry. Your takings stay sealed and safe.";
}
