// Shared ThiqaPay sealed payment core for the merchant bundle
// (merchant-src.js) and the customer pay bundle (pay-src.js), both in
// the one joined app, index.html. Merchant create, decrypt and
// finalize live in merchant mode. Customer mint and pay live in
// customer pay mode. This module carries the wallet sign in, hide
// Connect wallet, and finalize proof logic both sides share.
import { ethers } from "ethers";
import { ZamaSDK, bscTestnet } from "@zama-fhe/sdk";
import { createConfig } from "@zama-fhe/sdk/ethers";
import { web } from "@zama-fhe/sdk/web";
import { retryPublicDecrypt, isGatewayNotReadyError } from "./seal-finalize-retry.mjs";

export const THIQA = "0xde701da6fb8cfbca1bd9ac42f49c72050f8a6f32";
export const CTOKEN = "0xbD875FBC6048461f703691793049Da082CeF9e78";
export const UTOKEN = "0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC";
export const BSC_TESTNET_RPC = "https://data-seed-prebsc-1-s1.binance.org:8545";
export const BSC_TESTNET_CHAIN_ID = 97;
export const MAX_SEALED_MICRO = 100000000000n; // 100,000 cUSDCMock pilot limit
export const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";
export const REQUEST_STATUSES = ["Open", "Escrowed", "Paid", "Refunded", "Cancelled"];

export const thiqaAbi = [
  "function createRequest(bytes32 encryptedAmount, bytes inputProof, string currency, string purpose, uint8 mode, uint64 ttlSeconds) returns (uint256)",
  "function nextRequestId() view returns (uint256)",
  "function getRequest(uint256 id) view returns (address merchant, string currency, string purpose, uint8 status, address payer, uint256 createdAt, uint8 mode, uint256 expiresAt)",
  "function paymentProof(uint256 id) view returns (bytes32 settleToMerchant, bytes32 amountReceived)",
  "function myTakings() view returns (bytes32)",
  "function finalizePayment(uint256 id, bool settleToMerchant, bytes decryptionProof)",
  "event PaymentRequested(uint256 indexed id, address indexed merchant, string currency, string purpose, uint8 mode)"
];
export const tokenAbi = [
  "function confidentialTransferAndCall(address to, bytes32 encryptedAmount, bytes inputProof, bytes data) returns (bytes32)",
  "function confidentialTransfer(address to, bytes32 encryptedAmount, bytes inputProof) returns (bytes32)",
  "function confidentialBalanceOf(address account) view returns (bytes32)",
  "function wrap(address to, uint256 amount) returns (bytes32)"
];
export const erc20Abi = [
  "function mint(address to, uint256 amount)",
  "function approve(address spender, uint256 amount) returns (bool)",
  "function balanceOf(address account) view returns (uint256)"
];

export function makeReference() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  return "THQ-" + Array.from(bytes, (b) => chars[b % chars.length]).join("");
}

export function escHtml(value) {
  return String(value == null ? "" : value)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

// Log text may contain only the small safe markup ThiqaPay itself
// creates: bold, line breaks and BscScan testnet transaction links.
// Every other tag or attribute is escaped as plain text, including
// provider and error values a wallet or RPC might return.
export function safeLogHtml(value) {
  const text = String(value == null ? "" : value);
  const allowed = /<b>|<\/b>|<br\s*\/?>|<a href="https:\/\/testnet\.bscscan\.com\/tx\/0x[0-9a-fA-F]{64}">|<\/a>/g;
  let html = "";
  let last = 0;
  let match;
  while ((match = allowed.exec(text)) !== null) {
    html += escHtml(text.slice(last, match.index));
    html += match[0].startsWith("<br") ? "<br>" : match[0];
    last = match.index + match[0].length;
  }
  html += escHtml(text.slice(last));
  return html;
}

export function appendSafeLog(out, value) {
  if (!out || typeof document === "undefined") return null;
  const line = document.createElement("p");
  line.innerHTML = safeLogHtml(value);
  out.appendChild(line);
  return line;
}

// Exact micro units for a cUSDCMock amount. The decimal string is
// converted with BigInt, never through a floating point number, so
// mint, wrap and pay use the exact amount shown and never double it.
export function microFromValue(value) {
  let text = typeof value === "number" && Number.isFinite(value)
    ? String(value)
    : String(value == null ? "" : value).trim();
  if (!text) throw new Error("Enter amount");
  if (/^(?:\d{1,3}(?:,\d{3})+)(?:\.\d{1,6})?$/.test(text)) {
    text = text.replace(/,/g, "");
  }
  if (!/^\d{1,6}(?:\.\d{1,6})?$/.test(text)) {
    throw new Error("Enter a valid amount with maximum 6 decimal places. Maximum is 100,000 cUSDCMock.");
  }
  const parts = text.split(".");
  const whole = parts[0].replace(/^0+(?=\d)/, "");
  const fraction = (parts[1] || "").padEnd(6, "0");
  const micro = BigInt(whole) * 1000000n + BigInt(fraction || "0");
  if (micro <= 0n) {
    throw new Error("Amount is too small. Enter at least 0.000001 cUSDCMock.");
  }
  if (micro > MAX_SEALED_MICRO) {
    throw new Error("Amount is too large. Maximum is 100,000 cUSDCMock.");
  }
  return micro;
}

export function formatMicro(micro) {
  const whole = micro / 1000000n;
  const frac = String(micro % 1000000n).padStart(6, "0").replace(/0+$/, "");
  return whole.toString() + (frac ? "." + frac : "");
}

function normalizeChainId(value) {
  if (typeof value === "number") return value;
  const text = String(value == null ? "" : value).trim().toLowerCase();
  if (/^0x[0-9a-f]+$/.test(text)) return parseInt(text, 16);
  if (/^\d+$/.test(text)) return Number(text);
  return NaN;
}

// Recheck the live wallet immediately before a signature or chain
// transaction. A switch or add request resolving is not proof that
// the wallet is still on chain 97 with the captured account.
export async function assertWalletState(expectedAccount, ethereumProvider) {
  const provider = ethereumProvider ||
    (typeof window !== "undefined" ? window.ethereum : null);
  if (!provider || typeof provider.request !== "function") {
    throw new Error("Install a wallet first, for example MetaMask");
  }
  const chainId = normalizeChainId(await provider.request({ method: "eth_chainId" }));
  if (chainId !== BSC_TESTNET_CHAIN_ID) {
    throw new Error("Wrong network. Switch to BNB testnet chain 97, tap Connect wallet and sign in again.");
  }
  const accounts = await provider.request({ method: "eth_accounts" });
  const current = accounts && accounts[0] ? String(accounts[0]) : "";
  if (!current) {
    throw new Error("Wallet account is not connected. Tap Connect wallet and sign in again.");
  }
  if (expectedAccount &&
      current.toLowerCase() !== String(expectedAccount).toLowerCase()) {
    throw new Error("Wallet account changed during this step. Nothing was sent for the new account. Connect and sign in again, then retry.");
  }
  return current;
}

// The created Request ID comes from the confirmed PaymentRequested
// log, never from nextRequestId read before the transaction. Another
// merchant could create first and take that earlier ID.
export function parseCreatedRequestReceipt(receipt, expected) {
  const wanted = expected || {};
  const iface = new ethers.Interface(thiqaAbi);
  const matches = [];
  for (const log of (receipt && receipt.logs) || []) {
    if (!log || String(log.address || "").toLowerCase() !== THIQA.toLowerCase()) continue;
    let parsed = null;
    try { parsed = iface.parseLog(log); } catch (e) { continue; }
    if (!parsed || parsed.name !== "PaymentRequested") continue;
    const args = parsed.args;
    const merchant = String(args.merchant != null ? args.merchant : args[1] || "");
    const currency = String(args.currency != null ? args.currency : args[2] || "");
    const reference = String(args.purpose != null ? args.purpose : args[3] || "");
    const mode = Number(args.mode != null ? args.mode : args[4]);
    if (wanted.merchant && merchant.toLowerCase() !== String(wanted.merchant).toLowerCase()) continue;
    if (wanted.currency && currency !== String(wanted.currency)) continue;
    if (wanted.reference && reference !== String(wanted.reference)) continue;
    if (wanted.mode != null && mode !== Number(wanted.mode)) continue;
    matches.push(String(args.id != null ? args.id : args[0]));
  }
  const unique = [...new Set(matches)];
  if (unique.length !== 1) {
    throw new Error("The sealed request transaction confirmed, but ThiqaPay could not verify its PaymentRequested event. Do not create it again. Check the transaction on BscScan testnet and use the Request ID from that event.");
  }
  return unique[0];
}

function bigIntField(value) {
  try { return BigInt(value); } catch (e) { return 0n; }
}

// Validate that a request exists and that the unsigned pay link
// still describes the on-chain request. The link settlement label
// must be cUSDCMock. The quoted display currency, when present in
// the display text, must match the on-chain quoted currency.
export function validateExistingRequest(options) {
  const opts = options || {};
  const requestId = String(opts.requestId || "");
  const request = opts.request || [];
  if (!/^\d{1,20}$/.test(requestId)) {
    throw new Error("This link has no valid Request ID. Ask the merchant for a fresh customer pay link or QR code.");
  }
  if (opts.nextRequestId != null &&
      BigInt(requestId) >= bigIntField(opts.nextRequestId)) {
    throw new Error("Request " + requestId + " does not exist on BNB testnet. Do not pay this link. Ask the merchant for a fresh customer pay link or QR code.");
  }
  const merchant = String(request[0] || "");
  const quotedCurrency = String(request[1] || "");
  const reference = String(request[2] || "");
  const status = Number(request[3]);
  const mode = Number(request[6]);
  const expiresAt = bigIntField(request[7]);
  if (!merchant || merchant.toLowerCase() === ZERO_ADDRESS || expiresAt <= 0n) {
    throw new Error("Request " + requestId + " does not exist on BNB testnet. Do not pay this link. Ask the merchant for a fresh customer pay link or QR code.");
  }
  if (opts.expectedCurrency && String(opts.expectedCurrency) !== "cUSDCMock") {
    throw new Error("This link uses an unknown settlement currency. Do not pay it. Ask the merchant for a fresh customer pay link or QR code.");
  }
  if (opts.expectedReference && reference !== String(opts.expectedReference)) {
    throw new Error("This link reference does not match the on-chain request. Link reference: " +
      String(opts.expectedReference) + ". On-chain reference: " + (reference || "none") +
      ". Do not pay it. Ask the merchant for a fresh customer pay link or QR code.");
  }
  if (opts.expectedDisplayCurrency &&
      quotedCurrency !== String(opts.expectedDisplayCurrency)) {
    throw new Error("This link currency does not match the on-chain request. Link display currency: " +
      String(opts.expectedDisplayCurrency) + ". On-chain quoted currency: " + (quotedCurrency || "none") +
      ". Do not pay it. Ask the merchant for a fresh customer pay link or QR code.");
  }
  return { merchant, quotedCurrency, reference, status, mode, expiresAt };
}

export function validatePayableRequest(options) {
  const opts = options || {};
  const checked = validateExistingRequest(opts);
  const requestId = String(opts.requestId || "");
  if (checked.status !== 0) {
    const status = REQUEST_STATUSES[checked.status] || String(checked.status);
    throw new Error("Request " + requestId + " is " + status + ", not Open, so it cannot be paid again. Do not retry this link. Merchant should create a fresh sealed request and send the new link or QR.");
  }
  const nowMs = Number.isFinite(opts.nowMs) ? opts.nowMs : Date.now();
  if (checked.expiresAt * 1000n <= BigInt(Math.floor(nowMs))) {
    throw new Error("Request " + requestId + " has expired, so it cannot be paid. Merchant should create a fresh sealed request and send the new link or QR.");
  }
  if (opts.payerAccount &&
      checked.merchant.toLowerCase() === String(opts.payerAccount).toLowerCase()) {
    throw new Error("This is the merchant wallet for this request: " + checked.merchant +
      ". Switch your wallet to the customer account, tap Connect wallet and sign in again. Merchant cannot pay self.");
  }
  return checked;
}

function signInNonce() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function buildSignInMessage(address) {
  return [
    "ThiqaPay sign in",
    "",
    "Address: " + address,
    "Network: BNB testnet (chain 97)",
    "Test tokens only, no real money.",
    "This signature does not move funds.",
    "Timestamp: " + new Date().toISOString(),
    "Nonce: " + signInNonce()
  ].join("\n");
}

export function makeSdk() {
  const config = createConfig({ chains: [bscTestnet], relayers: { [bscTestnet.id]: web() }, ethereum: window.ethereum });
  return new ZamaSDK(config);
}

// Wallet session for customer pay mode in the joined app.
// Connect wallet pops the sign in message, and once signed in the
// Connect wallet button hides. It returns on disconnect, account
// change, wrong chain, or declined sign in.
export function createWalletSession(options) {
  const log = options.log;
  const walletId = options.walletId || "wallet";
  const actionsId = options.actionsId || "wallet-actions";
  const connectSelector = options.connectSelector || ".connect-wallet-btn";
  const state = {
    provider: undefined, signer: undefined, account: undefined,
    sdk: undefined, signedInAccount: null
  };
  let finalizeRunning = false, finalizeDone = false, finalizeDoneRequestId = "";

  function walletEl() { return document.getElementById(walletId); }
  function isSignedIn() {
    return !!(state.account && state.signedInAccount &&
      state.signedInAccount.toLowerCase() === state.account.toLowerCase());
  }
  function updateConnectVisibility() {
    const signedIn = isSignedIn();
    document.querySelectorAll(connectSelector).forEach((btn) => {
      btn.style.display = signedIn ? "none" : "";
      btn.setAttribute("aria-hidden", signedIn ? "true" : "false");
    });
    const actions = document.getElementById(actionsId);
    if (actions) actions.style.display = signedIn ? "flex" : "none";
    return signedIn;
  }
  function clearSession(statusText) {
    state.provider = undefined; state.signer = undefined;
    state.account = undefined; state.sdk = undefined;
    state.signedInAccount = null;
    const el = walletEl();
    if (el && statusText) el.textContent = statusText;
    updateConnectVisibility();
  }
  function disconnectWallet() {
    clearSession("Not connected");
    log("Disconnected from ThiqaPay on this page. Tap Connect wallet to sign in again.");
  }
  async function switchWallet() {
    clearSession("Not connected");
    try {
      await window.ethereum.request({ method: "wallet_requestPermissions", params: [{ eth_accounts: {} }] });
    } catch (e) {
      if (e && e.code === 4001) {
        const el = walletEl();
        if (el) el.textContent = "Not signed in. Wallet switch was declined. Tap Connect wallet to sign in.";
        updateConnectVisibility();
        return;
      }
    }
    try { await connect(); } catch (e) { updateConnectVisibility(); log("Error: " + escHtml(e.shortMessage || e.message || e)); }
  }
  if (window.ethereum && window.ethereum.on) {
    window.ethereum.on("accountsChanged", (accounts) => {
      const next = accounts && accounts[0];
      if (!next || !state.signedInAccount || next.toLowerCase() !== state.signedInAccount.toLowerCase()) {
        clearSession(next ? "Wallet account changed. Tap Connect wallet to sign in with this account." : "Not connected");
      }
    });
    window.ethereum.on("chainChanged", (chainId) => {
      if (String(chainId).toLowerCase() !== "0x61") {
        clearSession("Wrong network. Tap Connect wallet to switch to BNB testnet and sign in.");
      } else {
        updateConnectVisibility();
      }
    });
  }
  async function connect() {
    if (!window.ethereum) throw new Error("Install a wallet first, for example MetaMask");
    state.signedInAccount = null;
    const el = walletEl();
    if (el) el.textContent = "Connecting wallet...";
    updateConnectVisibility();
    const accounts = await window.ethereum.request({ method: "eth_requestAccounts" });
    if (!accounts || !accounts[0]) throw new Error("No wallet account returned");
    try { await window.ethereum.request({ method: "wallet_switchEthereumChain", params: [{ chainId: "0x61" }] }); }
    catch (e) {
      if (e && e.code === 4001) {
        if (el) el.textContent = "Not signed in. BNB testnet switch was declined. Tap Connect wallet again.";
        updateConnectVisibility();
        throw new Error("Not signed in. BNB testnet switch was declined. Tap Connect wallet again and accept the switch and sign in message.");
      }
      await window.ethereum.request({ method: "wallet_addEthereumChain", params: [{ chainId: "0x61", chainName: "BNB Smart Chain Testnet", rpcUrls: [BSC_TESTNET_RPC], nativeCurrency: { name: "tBNB", symbol: "tBNB", decimals: 18 }, blockExplorerUrls: ["https://testnet.bscscan.com"] }] });
    }
    await assertWalletState(accounts[0]);
    state.provider = new ethers.BrowserProvider(window.ethereum);
    state.signer = await state.provider.getSigner();
    state.account = await state.signer.getAddress();
    if (!state.account || state.account.toLowerCase() !== String(accounts[0]).toLowerCase()) {
      clearSession("Wallet account changed. Tap Connect wallet to sign in with this account.");
      throw new Error("Wallet account changed during connect. Tap Connect wallet and sign in again.");
    }
    await assertWalletState(state.account);
    // Sign in message pops up in the wallet right after connecting.
    // personal_sign only proves this address is yours, it moves no funds.
    if (el) el.textContent = "Wallet connected. Sign the ThiqaPay sign in message in your wallet to continue.";
    const message = buildSignInMessage(state.account);
    let signature;
    try {
      signature = await window.ethereum.request({
        method: "personal_sign",
        params: [ethers.hexlify(ethers.toUtf8Bytes(message)), state.account]
      });
    } catch (e) {
      state.signedInAccount = null;
      if (el) el.textContent = "Not signed in. Tap Connect wallet again and sign the sign in message to continue.";
      updateConnectVisibility();
      if (e && e.code === 4001) throw new Error("Not signed in. You declined the wallet sign in message. Tap Connect wallet again to sign in.");
      throw e;
    }
    await assertWalletState(state.account);
    const recovered = ethers.verifyMessage(message, signature);
    if (!recovered || recovered.toLowerCase() !== state.account.toLowerCase()) {
      state.signedInAccount = null;
      if (el) el.textContent = "Not signed in. Signature did not match the connected address. Tap Connect wallet again.";
      updateConnectVisibility();
      throw new Error("Not signed in. Sign in signature does not match the connected address.");
    }
    state.signedInAccount = state.account;
    state.sdk = makeSdk();
    if (el) el.textContent = "Connected " + state.account + " on BNB testnet. Signed in.";
    updateConnectVisibility();
    log("Connected <b>" + escHtml(state.account) + "</b>. Signed in. Good to go.");
    return state.account;
  }
  async function assertAccount(expectedAccount) {
    const expected = expectedAccount || state.account;
    if (!expected || !isSignedIn() ||
        state.signedInAccount.toLowerCase() !== String(expected).toLowerCase()) {
      clearSession("Wallet account changed. Tap Connect wallet to sign in with this account.");
      throw new Error("Wallet account changed during this step. Nothing was sent for the new account. Connect and sign in again, then retry.");
    }
    try {
      return await assertWalletState(expected);
    } catch (e) {
      clearSession("Wallet account or network changed. Tap Connect wallet to switch to BNB testnet and sign in again.");
      throw e;
    }
  }
  async function ensure(expectedAccount) {
    // Signed in gate for mint and wrap, pay and finalize. A tap on
    // those buttons may pop the wallet, page load never does. With
    // no captured account, a payer may switch wallet and sign in as
    // the new payer. With a captured account, a change stops the
    // pending step instead of silently retargeting it.
    if (state.signer && isSignedIn()) {
      try {
        await assertAccount(expectedAccount || state.account);
        return state.account;
      } catch (e) {
        if (expectedAccount) throw e;
        log("Wallet account or network changed. Connect and sign in again with the new account.");
      }
    }
    await connect();
    if (expectedAccount &&
        state.account.toLowerCase() !== String(expectedAccount).toLowerCase()) {
      clearSession("Wallet account changed. Tap Connect wallet to sign in with this account.");
      throw new Error("Wallet account changed during this step. Nothing was sent for the new account. Connect and sign in again, then retry.");
    }
    return state.account;
  }
  function txLink(hash) {
    const value = String(hash || "");
    if (!/^0x[0-9a-fA-F]{64}$/.test(value)) return escHtml(value);
    return '<a href="https://testnet.bscscan.com/tx/' + value + '">' + value.slice(0, 10) + "...</a>";
  }
  async function waitTx(tx, label) {
    log(label + " sent " + txLink(tx.hash) + " waiting...");
    const receipt = await tx.wait();
    log(label + " confirmed, block " + receipt.blockNumber);
    return receipt;
  }
  function thiqaContract(runner) {
    return new ethers.Contract(THIQA, thiqaAbi, runner || state.signer);
  }
  // Read a request without a wallet, for the customer status check.
  async function readRequest(requestId) {
    const runner = state.signer || new ethers.JsonRpcProvider(BSC_TESTNET_RPC);
    return thiqaContract(runner).getRequest(BigInt(requestId));
  }
  async function readRequestState(requestId) {
    const runner = state.signer || new ethers.JsonRpcProvider(BSC_TESTNET_RPC);
    const thiqa = thiqaContract(runner);
    const results = await Promise.allSettled([
      thiqa.getRequest(BigInt(requestId)),
      thiqa.nextRequestId()
    ]);
    if (results[0].status !== "fulfilled") throw results[0].reason;
    return {
      request: results[0].value,
      nextRequestId: results[1].status === "fulfilled" ? results[1].value : null
    };
  }
  // Finalize proof is merchant-only in the app: the same wallet that
  // created the request must finalize it. Only settle yes or no
  // becomes public, Paid or Refunded. Amount stays sealed. Gateway
  // readiness retries with backoff, payment stays escrowed meanwhile.
  async function finalize(requestId, setButton, expected) {
    if (finalizeRunning) { log("Finalize already running. Please wait."); return null; }
    const capturedRequestId = String(requestId || "").trim();
    finalizeRunning = true;
    if (setButton) setButton(true);
    try {
      if (!/^\d{1,20}$/.test(capturedRequestId)) {
        throw new Error("Enter the Request ID first, then finalize that same Request ID.");
      }
      await ensure();
      const capturedAccount = state.account;
      const capturedSdk = state.sdk;
      const thiqa = thiqaContract();
      const chainState = await readRequestState(capturedRequestId);
      const before = chainState.request;
      const checked = validateExistingRequest({
        requestId: capturedRequestId,
        request: before,
        nextRequestId: chainState.nextRequestId,
        expectedReference: expected && expected.reference,
        expectedCurrency: expected && expected.currency,
        expectedDisplayCurrency: expected && expected.displayCurrency
      });
      const creatorWallet = checked.merchant;
      if (creatorWallet.toLowerCase() !== capturedAccount.toLowerCase()) {
        throw new Error("Merchant must finalize. This request was created by " +
          creatorWallet +
          ". Switch to that same merchant wallet in merchant mode, connect and sign in, then finalize.");
      }
      const beforeStatus = checked.status;
      if (beforeStatus === 2 || beforeStatus === 3) {
        finalizeDone = true;
        finalizeDoneRequestId = capturedRequestId;
        log("<b>Done. Request " + escHtml(capturedRequestId) + " status: " + REQUEST_STATUSES[beforeStatus] + "</b>. Amount stayed sealed.");
        return REQUEST_STATUSES[beforeStatus];
      }
      if (beforeStatus !== 1) {
        throw new Error("Request " + capturedRequestId + " status is " + (REQUEST_STATUSES[beforeStatus] || beforeStatus) + ", not Escrowed. Finalize works after the customer payment is escrowed.");
      }
      const proof = await thiqa.paymentProof(BigInt(capturedRequestId));
      log("Asking Zama KMS for settle proof, only yes or no is revealed...");
      const res = await retryPublicDecrypt(
        () => capturedSdk.decryption.decryptPublicValues([proof[0]]),
        {
          onWait: ({ attempt, delayMs }) => {
            const seconds = Math.round(delayMs / 1000);
            log("Waiting for Zama gateway to prepare the settle proof, attempt " + attempt + " was not ready yet. Payment is escrowed and safe. Do not create or pay again. Checking again in " + seconds + " seconds...");
          }
        }
      );
      const settle = Boolean(res.clearValues[proof[0]]);
      log("Settle to merchant: <b>" + settle + "</b>");
      await assertAccount(capturedAccount);
      const tx = await thiqa.finalizePayment(BigInt(capturedRequestId), settle, res.decryptionProof);
      await waitTx(tx, "Finalize");
      const req = await thiqa.getRequest(BigInt(capturedRequestId));
      const finalStatus = Number(req[3]);
      if (finalStatus === 2 || finalStatus === 3) {
        finalizeDone = true;
        finalizeDoneRequestId = capturedRequestId;
      }
      log("<b>Done. Request " + escHtml(capturedRequestId) + " status: " + escHtml(REQUEST_STATUSES[finalStatus] || finalStatus) + "</b>. Amount stayed sealed.");
      return REQUEST_STATUSES[finalStatus];
    } catch (e) {
      if (e && (e.code === "THIQA_GATEWAY_NOT_READY" || isGatewayNotReadyError(e))) {
        log("<b>Zama gateway is still preparing the settle proof.</b> Your payment is escrowed and safe. Wait 1 minute, then tap Finalize payment again with the same Request ID " + escHtml(capturedRequestId) + ". Do not create or pay again.");
      } else {
        log("Error: " + escHtml(e.shortMessage || e.message || e));
      }
      return null;
    } finally {
      finalizeRunning = false;
      if (setButton) {
        if (finalizeDone && finalizeDoneRequestId === capturedRequestId) {
          setButton(true, "Finalized");
        } else {
          setButton(false);
        }
      }
    }
  }
  function resetFinalize(requestId) {
    if (finalizeRunning) return;
    if (!requestId || finalizeDoneRequestId !== String(requestId)) {
      finalizeDone = false;
      finalizeDoneRequestId = "";
    }
  }
  function isFinalizeRunning() { return finalizeRunning; }
  return {
    state, connect, ensure, assertAccount, disconnectWallet, switchWallet,
    updateConnectVisibility, isSignedIn, clearSession, waitTx,
    thiqaContract, readRequest, readRequestState, finalize, resetFinalize,
    isFinalizeRunning
  };
}
