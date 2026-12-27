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

// Exact micro units for a cUSDCMock amount, 6 decimals, never doubled.
export function microFromValue(value) {
  const v = Number(value);
  if (!v || v <= 0) throw new Error("Enter amount");
  const micro = BigInt(Math.round(v * 1000000));
  if (micro <= 0n) throw new Error("Amount is too small. Enter at least 0.000001 cUSDCMock.");
  return micro;
}

export function formatMicro(micro) {
  const whole = micro / 1000000n;
  const frac = String(micro % 1000000n).padStart(6, "0").replace(/0+$/, "");
  return whole.toString() + (frac ? "." + frac : "");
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
  let finalizeRunning = false, finalizeDone = false;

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
    try { await connect(); } catch (e) { updateConnectVisibility(); log("Error: " + (e.shortMessage || e.message)); }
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
    state.provider = new ethers.BrowserProvider(window.ethereum);
    state.signer = await state.provider.getSigner();
    state.account = await state.signer.getAddress();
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
    log("Connected <b>" + state.account + "</b>. Signed in. Good to go.");
    return state.account;
  }
  async function ensure() {
    // Signed in gate for mint and wrap, pay and finalize. A tap on
    // those buttons may pop the wallet, page load never does.
    if (state.signer && isSignedIn()) {
      const current = await window.ethereum.request({ method: "eth_accounts" }).catch(() => []);
      if (current && current[0] && current[0].toLowerCase() === state.account.toLowerCase()) return;
      log("Wallet account changed. Connect and sign in again with the new account.");
      clearSession("Wallet account changed. Tap Connect wallet to sign in with this account.");
    }
    await connect();
  }
  function txLink(hash) {
    return '<a href="https://testnet.bscscan.com/tx/' + escHtml(hash) + '">' + escHtml(hash.slice(0, 10)) + "...</a>";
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
  // Finalize proof is merchant-only in the app: the same wallet that
  // created the request must finalize it. Only settle yes or no
  // becomes public, Paid or Refunded. Amount stays sealed. Gateway
  // readiness retries with backoff, payment stays escrowed meanwhile.
  async function finalize(requestId, setButton) {
    if (finalizeRunning) { log("Finalize already running. Please wait."); return; }
    finalizeRunning = true;
    if (setButton) setButton(true);
    try {
      await ensure();
      if (!/^\d+$/.test(String(requestId))) {
        throw new Error("Enter the Request ID first, then finalize that same Request ID.");
      }
      const thiqa = thiqaContract();
      const before = await thiqa.getRequest(BigInt(requestId));
      const creatorWallet = String(before[0] || "");
      if (!creatorWallet || !state.account || creatorWallet.toLowerCase() !== state.account.toLowerCase()) {
        throw new Error("Merchant must finalize. This request was created by " +
          creatorWallet.slice(0, 6) + "..." + creatorWallet.slice(-4) +
          ". Switch to that same merchant wallet in merchant mode, connect and sign in, then finalize.");
      }
      const beforeStatus = Number(before[3]);
      if (beforeStatus === 2 || beforeStatus === 3) {
        finalizeDone = true;
        log("<b>Done. Request " + requestId + " status: " + REQUEST_STATUSES[beforeStatus] + "</b>. Amount stayed sealed.");
        return REQUEST_STATUSES[beforeStatus];
      }
      if (beforeStatus !== 1) {
        throw new Error("Request " + requestId + " status is " + (REQUEST_STATUSES[beforeStatus] || beforeStatus) + ", not Escrowed. Finalize works after the customer payment is escrowed.");
      }
      const proof = await thiqa.paymentProof(BigInt(requestId));
      log("Asking Zama KMS for settle proof, only yes or no is revealed...");
      const res = await retryPublicDecrypt(
        () => state.sdk.decryption.decryptPublicValues([proof[0]]),
        {
          onWait: ({ attempt, delayMs }) => {
            const seconds = Math.round(delayMs / 1000);
            log("Waiting for Zama gateway to prepare the settle proof, attempt " + attempt + " was not ready yet. Payment is escrowed and safe. Do not create or pay again. Checking again in " + seconds + " seconds...");
          }
        }
      );
      const settle = Boolean(res.clearValues[proof[0]]);
      log("Settle to merchant: <b>" + settle + "</b>");
      const tx = await thiqa.finalizePayment(BigInt(requestId), settle, res.decryptionProof);
      await waitTx(tx, "Finalize");
      const req = await thiqa.getRequest(BigInt(requestId));
      const finalStatus = Number(req[3]);
      if (finalStatus === 2 || finalStatus === 3) finalizeDone = true;
      log("<b>Done. Request " + requestId + " status: " + REQUEST_STATUSES[finalStatus] + "</b>. Amount stayed sealed.");
      return REQUEST_STATUSES[finalStatus];
    } catch (e) {
      if (e && (e.code === "THIQA_GATEWAY_NOT_READY" || isGatewayNotReadyError(e))) {
        log("<b>Zama gateway is still preparing the settle proof.</b> Your payment is escrowed and safe. Wait 1 minute, then tap Finalize payment again with the same Request ID " + requestId + ". Do not create or pay again.");
      } else {
        log("Error: " + (e.shortMessage || e.message));
      }
      return null;
    } finally {
      finalizeRunning = false;
      if (setButton) {
        if (finalizeDone) setButton(true, "Finalized");
        else setButton(false);
      }
    }
  }
  function resetFinalize() {
    finalizeDone = false;
  }
  return {
    state, connect, ensure, disconnectWallet, switchWallet,
    updateConnectVisibility, isSignedIn, clearSession, waitTx,
    thiqaContract, readRequest, finalize, resetFinalize
  };
}
