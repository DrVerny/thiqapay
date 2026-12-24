// Retry helper for Zama public decryption during ThiqaPay finalize.
// The settle ciphertext can take time to become ready on the gateway.
// That delay is safe: the payment stays escrowed on chain while we wait.

export const FINALIZE_RETRY_DELAYS_MS = [5000, 10000, 15000, 30000, 30000, 45000, 60000, 60000];

export function isGatewayNotReadyError(error) {
  if (!error) return false;
  const parts = [
    error.message,
    error.shortMessage,
    error.code,
    error.status,
    error.statusCode,
    error.name
  ];
  try {
    if (error.cause) parts.push(error.cause.message, error.cause.code, error.cause.status);
  } catch (e) {}
  const text = parts.filter(Boolean).join(" ").toLowerCase();
  return (
    text.includes("readiness_check_timed_out") ||
    text.includes("readiness check timed out") ||
    text.includes("ciphertext not ready") ||
    text.includes("not ready for decryption") ||
    text.includes("gateway") && text.includes("not ready") ||
    /\b503\b/.test(text)
  );
}

export class GatewayNotReadyError extends Error {
  constructor(lastError, attempts) {
    super("Zama gateway is still preparing the settle proof.");
    this.name = "GatewayNotReadyError";
    this.code = "THIQA_GATEWAY_NOT_READY";
    this.attempts = attempts;
    this.cause = lastError;
  }
}

function defaultSleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// decryptOnce: async function that performs one publicDecrypt attempt.
// onWait: optional function called before each wait with
// { attempt, nextAttempt, delayMs, error }.
export async function retryPublicDecrypt(decryptOnce, options = {}) {
  const delays = options.delaysMs || FINALIZE_RETRY_DELAYS_MS;
  const sleep = options.sleep || defaultSleep;
  const onWait = options.onWait || function () {};
  const now = options.now || Date.now;
  const maxElapsedMs = options.maxElapsedMs == null ? 5 * 60 * 1000 : options.maxElapsedMs;
  const startedAt = now();
  let attempt = 0;
  while (true) {
    attempt += 1;
    try {
      return await decryptOnce(attempt);
    } catch (error) {
      if (!isGatewayNotReadyError(error)) throw error;
      if (attempt > delays.length) {
        throw new GatewayNotReadyError(error, attempt);
      }
      const delayMs = delays[attempt - 1];
      if (now() - startedAt + delayMs > maxElapsedMs) {
        throw new GatewayNotReadyError(error, attempt);
      }
      onWait({ attempt, nextAttempt: attempt + 1, delayMs, error });
      await sleep(delayMs);
    }
  }
}
