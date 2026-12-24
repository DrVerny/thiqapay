import { ethers } from "ethers";
import { ZamaSDK, bscTestnet } from "@zama-fhe/sdk";
import { createConfig } from "@zama-fhe/sdk/ethers";
import { web } from "@zama-fhe/sdk/web";
import { retryPublicDecrypt, isGatewayNotReadyError } from "./seal-finalize-retry.mjs";
import { isZeroHandle, formatTakings, friendlyDecryptError } from "./seal-decrypt.mjs";

const THIQA = "0xde701da6fb8cfbca1bd9ac42f49c72050f8a6f32";
const CTOKEN = "0xbD875FBC6048461f703691793049Da082CeF9e78";
const UTOKEN = "0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC";
const out = document.getElementById("out");
let provider, signer, account, sdk, signedInAccount = null, requestId = localStorage.getItem("thiqapay-seal-request") || "";
let finalizeRunning = false, finalizeDone = false, decryptRunning = false;

function makeReference(){const chars="ABCDEFGHJKLMNPQRSTUVWXYZ23456789";const bytes=new Uint8Array(6);crypto.getRandomValues(bytes);return "THQ-"+Array.from(bytes,b=>chars[b%chars.length]).join("");}
let reference=localStorage.getItem("thiqapay-seal-reference")||makeReference();
function showReference(){localStorage.setItem("thiqapay-seal-reference",reference);document.getElementById("reference").value=reference;}
window.newReference=()=>{reference=makeReference();showReference();log("New reference code <b>"+reference+"</b>");};
function log(msg) { out.innerHTML += "<p>" + msg + "</p>"; }
function txLink(hash) { return '<a href="https://testnet.bscscan.com/tx/' + hash + '">' + hash.slice(0, 10) + "...</a>"; }
async function waitTx(tx, label) { log(label + " sent " + txLink(tx.hash) + " waiting..."); const r = await tx.wait(); log(label + " confirmed, block " + r.blockNumber); return r; }
function setFinalizeButton(disabled, label) {
  const btn = document.getElementById("finalize-btn");
  if (!btn) return;
  btn.disabled = Boolean(disabled);
  btn.setAttribute("aria-disabled", disabled ? "true" : "false");
  btn.textContent = label || (disabled ? "Finalizing, please wait..." : "Finalize payment");
}
function resetFinalizeButton() {
  finalizeDone = false;
  if (!finalizeRunning) setFinalizeButton(false);
}

const thiqaAbi = [
  "function createRequest(bytes32 encryptedAmount, bytes inputProof, string currency, string purpose, uint8 mode, uint64 ttlSeconds) returns (uint256)",
  "function nextRequestId() view returns (uint256)",
  "function getRequest(uint256 id) view returns (address merchant, string currency, string purpose, uint8 status, address payer, uint256 createdAt, uint8 mode, uint256 expiresAt)",
  "function paymentProof(uint256 id) view returns (bytes32 settleToMerchant, bytes32 amountReceived)",
  "function myTakings() view returns (bytes32)",
  "function finalizePayment(uint256 id, bool settleToMerchant, bytes decryptionProof)",
  "event PaymentRequested(uint256 indexed id, address indexed merchant, string currency, string purpose, uint8 mode)"
];
const tokenAbi = [
  "function confidentialTransferAndCall(address to, bytes32 encryptedAmount, bytes inputProof, bytes data) returns (bytes32)",
  "function wrap(address to, uint256 amount) returns (bytes32)"
];
const erc20Abi = [
  "function mint(address to, uint256 amount)",
  "function approve(address spender, uint256 amount) returns (bool)",
  "function balanceOf(address account) view returns (uint256)"
];

function signInNonce() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
}
function buildSignInMessage(address) {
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

// Once connected and signed in, the Connect wallet button goes away.
// It returns on disconnect, account change, wrong chain, or declined
// sign in. Detecting an account alone never hides it.
function isSealSignedIn() {
  return !!(account && signedInAccount && signedInAccount.toLowerCase() === account.toLowerCase());
}
function updateSealConnectVisibility() {
  const signedIn = isSealSignedIn();
  document.querySelectorAll(".connect-wallet-btn").forEach((btn) => {
    btn.style.display = signedIn ? "none" : "";
    btn.setAttribute("aria-hidden", signedIn ? "true" : "false");
  });
  const actions = document.getElementById("wallet-actions");
  if (actions) actions.style.display = signedIn ? "flex" : "none";
  return signedIn;
}
function clearSealSession(statusText) {
  provider = undefined; signer = undefined; account = undefined; sdk = undefined;
  signedInAccount = null;
  const walletEl = document.getElementById("wallet");
  if (walletEl && statusText) walletEl.textContent = statusText;
  updateSealConnectVisibility();
}
window.sealDisconnectWallet = () => { clearSealSession("Not connected"); log("Disconnected from ThiqaPay on this page. Tap Connect wallet to sign in again."); };
window.sealSwitchWallet = async () => {
  clearSealSession("Not connected");
  try {
    await window.ethereum.request({ method: "wallet_requestPermissions", params: [{ eth_accounts: {} }] });
  } catch (e) {
    if (e && e.code === 4001) {
      document.getElementById("wallet").textContent = "Not signed in. Wallet switch was declined. Tap Connect wallet to sign in.";
      updateSealConnectVisibility();
      return;
    }
  }
  try { await connect(); } catch (e) { updateSealConnectVisibility(); log("Error: " + (e.shortMessage || e.message)); }
};
if (window.ethereum && window.ethereum.on) {
  window.ethereum.on("accountsChanged", (accounts) => {
    const next = accounts && accounts[0];
    if (!next || !signedInAccount || next.toLowerCase() !== signedInAccount.toLowerCase()) {
      clearSealSession(next ? "Wallet account changed. Tap Connect wallet to sign in with this account." : "Not connected");
    }
  });
  window.ethereum.on("chainChanged", (chainId) => {
    if (String(chainId).toLowerCase() !== "0x61") {
      clearSealSession("Wrong network. Tap Connect wallet to switch to BNB testnet and sign in.");
    } else {
      updateSealConnectVisibility();
    }
  });
}
async function connect() {
  if (!window.ethereum) throw new Error("Install a wallet first, for example MetaMask");
  signedInAccount = null;
  const walletEl = document.getElementById("wallet");
  walletEl.textContent = "Connecting wallet...";
  updateSealConnectVisibility();
  const accounts = await window.ethereum.request({ method: "eth_requestAccounts" });
  if (!accounts || !accounts[0]) throw new Error("No wallet account returned");
  try { await window.ethereum.request({ method: "wallet_switchEthereumChain", params: [{ chainId: "0x61" }] }); }
  catch (e) {
    if (e && e.code === 4001) {
      walletEl.textContent = "Not signed in. BNB testnet switch was declined. Tap Connect wallet again."; updateSealConnectVisibility();
      throw new Error("Not signed in. BNB testnet switch was declined. Tap Connect wallet again and accept the switch and sign in message.");
    }
    await window.ethereum.request({ method: "wallet_addEthereumChain", params: [{ chainId: "0x61", chainName: "BNB Smart Chain Testnet", rpcUrls: ["https://data-seed-prebsc-1-s1.binance.org:8545"], nativeCurrency: { name: "tBNB", symbol: "tBNB", decimals: 18 }, blockExplorerUrls: ["https://testnet.bscscan.com"] }] });
  }
  provider = new ethers.BrowserProvider(window.ethereum);
  signer = await provider.getSigner();
  account = await signer.getAddress();
  // Sign in message pops up in the wallet right after connecting.
  // personal_sign only proves this address is yours, it moves no funds.
  walletEl.textContent = "Wallet connected. Sign the ThiqaPay sign in message in your wallet to continue.";
  const message = buildSignInMessage(account);
  let signature;
  try {
    signature = await window.ethereum.request({
      method: "personal_sign",
      params: [ethers.hexlify(ethers.toUtf8Bytes(message)), account]
    });
  } catch (e) {
    signedInAccount = null;
    walletEl.textContent = "Not signed in. Tap Connect wallet again and sign the sign in message to continue."; updateSealConnectVisibility();
    if (e && e.code === 4001) throw new Error("Not signed in. You declined the wallet sign in message. Tap Connect wallet again to sign in.");
    throw e;
  }
  const recovered = ethers.verifyMessage(message, signature);
  if (!recovered || recovered.toLowerCase() !== account.toLowerCase()) {
    signedInAccount = null;
    walletEl.textContent = "Not signed in. Signature did not match the connected address. Tap Connect wallet again."; updateSealConnectVisibility();
    throw new Error("Not signed in. Sign in signature does not match the connected address.");
  }
  signedInAccount = account;
  const config = createConfig({ chains: [bscTestnet], relayers: { [bscTestnet.id]: web() }, ethereum: window.ethereum });
  sdk = new ZamaSDK(config);
  walletEl.textContent = "Connected " + account + " on BNB testnet. Signed in.";
  updateSealConnectVisibility();
  log("Connected <b>" + account + "</b>. Signed in. Good to go.");
  return account;
}
async function ensure() {
  // Signed in gate for create, mint and wrap, pay and finalize.
  // A tap on those buttons may pop the wallet, page load never does.
  if (signer && account && signedInAccount && signedInAccount.toLowerCase() === account.toLowerCase()) {
    const current = await window.ethereum.request({ method: "eth_accounts" }).catch(() => []);
    if (current && current[0] && current[0].toLowerCase() === account.toLowerCase()) return;
    log("Wallet account changed. Connect and sign in again with the new account."); clearSealSession("Wallet account changed. Tap Connect wallet to sign in with this account.");
  }
  await connect();
}
function amountMicro() {
  const v = Number(document.getElementById("amount").value);
  if (!v || v <= 0) throw new Error("Enter amount");
  return BigInt(Math.round(v * 1000000));
}

window.sealConnect = async () => { try { await connect(); } catch (e) { updateSealConnectVisibility(); log("Error: " + (e.shortMessage || e.message)); } };

window.createSealed = async () => {
  try {
    await ensure();
    const micro = amountMicro();
    log("Encrypting amount with Zama FHE. Your wallet will pop up after encryption, please wait and tap once only...");
    const enc = await sdk.encrypt({ values: [{ value: micro, type: "euint64" }], contractAddress: THIQA, userAddress: account });
    const thiqa = new ethers.Contract(THIQA, thiqaAbi, signer);
    const before = await thiqa.nextRequestId();
    const mode = Number(document.getElementById("mode").value);
    const tx = await thiqa.createRequest(enc.encryptedValues[0], enc.inputProof, "USDT", reference, mode, 3600);
    await waitTx(tx, "Sealed request");
    requestId = before.toString();
    localStorage.setItem("thiqapay-seal-request", requestId);
    document.getElementById("request").value = requestId;
    resetFinalizeButton();
    log("<b>Sealed request created. Reference " + reference + ", on-chain Request ID " + requestId + "</b>. Now switch your wallet to a second account, customer, tap Connect wallet and sign in again, then pay.");
  } catch (e) { log("Error: " + (e.shortMessage || e.message)); }
};

window.getTestTokens = async () => {
  try {
    await ensure();
    const rid = document.getElementById("request").value.trim();
    if (rid !== "") {
      const thiqa = new ethers.Contract(THIQA, thiqaAbi, signer);
      const req = await thiqa.getRequest(BigInt(rid));
      if (req[0].toLowerCase() === account.toLowerCase()) throw new Error("Switch your wallet to the customer account first, tap Connect wallet and sign in again, then mint and wrap. Merchant account cannot pay self.");
    }
    const micro = amountMicro(); // Exact amount only, never double.
    const usdc = new ethers.Contract(UTOKEN, erc20Abi, signer);
    await waitTx(await usdc.mint(account, micro), "Mint USDCMock");
    await waitTx(await usdc.approve(CTOKEN, micro), "Approve wrap");
    const ctoken = new ethers.Contract(CTOKEN, tokenAbi, signer);
    await waitTx(await ctoken.wrap(account, micro), "Wrap to cUSDCMock");
    log("<b>Exact amount ready in customer wallet: " + (Number(micro) / 1000000) + " cUSDCMock.</b> Now pay sealed request.");
  } catch (e) { log("Error: " + (e.shortMessage || e.message)); }
};

window.paySealed = async () => {
  try {
    await ensure();
    requestId = document.getElementById("request").value.trim();
    if (requestId === "") throw new Error("Enter request ID");
    const micro = amountMicro();
    log("Encrypting customer payment amount. Your wallet will pop up after encryption, please wait...");
    const enc = await sdk.encrypt({ values: [{ value: micro, type: "euint64" }], contractAddress: CTOKEN, userAddress: account });
    const data = ethers.AbiCoder.defaultAbiCoder().encode(["uint256"], [BigInt(requestId)]);
    const ctoken = new ethers.Contract(CTOKEN, tokenAbi, signer);
    const tx = await ctoken.confidentialTransferAndCall(THIQA, enc.encryptedValues[0], enc.inputProof, data);
    await waitTx(tx, "Sealed payment to escrow");
    resetFinalizeButton();
    log("<b>Payment escrowed, amount sealed.</b> Now finalize with public proof.");
  } catch (e) { log("Error: " + (e.shortMessage || e.message)); }
};

window.finalizeSealed = async () => {
  if (finalizeRunning) return log("Finalize already running. Please wait.");
  finalizeRunning = true; setFinalizeButton(true);
  try { await ensure();
    requestId = document.getElementById("request").value.trim();
    if (!/^\d+$/.test(requestId)) throw new Error("Create a sealed request first so the Request ID is filled, then finalize that same Request ID.");
    const thiqa = new ethers.Contract(THIQA, thiqaAbi, signer);
    const statuses = ["Open", "Escrowed", "Paid", "Refunded", "Cancelled"];
    const before = await thiqa.getRequest(BigInt(requestId));
    const beforeStatus = Number(before[3]);
    if (beforeStatus === 2 || beforeStatus === 3) {
      finalizeDone = true;
      log("<b>Done. Request " + requestId + " status: " + statuses[beforeStatus] + "</b>. Amount stayed sealed.");
      return;
    }
    if (beforeStatus !== 1) {
      throw new Error("Request " + requestId + " status is " + (statuses[beforeStatus] || beforeStatus) + ", not Escrowed. Finalize works after the customer payment is escrowed.");
    }
    const proof = await thiqa.paymentProof(BigInt(requestId));
    log("Asking Zama KMS for settle proof, only yes or no is revealed...");
    const res = await retryPublicDecrypt(
      () => sdk.decryption.decryptPublicValues([proof[0]]),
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
    log("<b>Done. Request " + requestId + " status: " + statuses[finalStatus] + "</b>. Amount stayed sealed.");
  } catch (e) {
    if (e && (e.code === "THIQA_GATEWAY_NOT_READY" || isGatewayNotReadyError(e))) {
      log("<b>Zama gateway is still preparing the settle proof.</b> Your payment is escrowed and safe. Wait 1 minute, then tap Finalize payment again with the same Request ID " + requestId + ". Do not create or pay again.");
    } else {
      log("Error: " + (e.shortMessage || e.message));
    }
  } finally {
    finalizeRunning = false;
    if (finalizeDone) setFinalizeButton(true, "Finalized");
    else setFinalizeButton(false);
  }
};

window.decryptTakings = async () => {
  if (decryptRunning) return;
  decryptRunning = true;
  const btn = document.getElementById("decrypt-btn");
  const valueEl = document.getElementById("decrypt-balance-value");
  const statusEl = document.getElementById("decrypt-out");
  if (btn) { btn.disabled = true; btn.textContent = "Decrypting, please wait..."; }
  try {
    if (statusEl) statusEl.textContent = "Connect wallet and sign in first if your wallet pops up.";
    await ensure();
    const thiqa = new ethers.Contract(THIQA, thiqaAbi, signer);
    const handle = await thiqa.myTakings();
    let micro = 0n;
    if (isZeroHandle(handle)) {
      if (statusEl) statusEl.textContent = "No sealed takings yet for this merchant wallet. Your balance is 0.00 cUSDCMock.";
    } else {
      if (statusEl) statusEl.textContent = "Sign the decrypt message in your wallet. It only lets you see your own takings, it moves no funds.";
      const values = await sdk.decryption.decryptValues([{ encryptedValue: handle, contractAddress: THIQA }]);
      const clear = values[handle] != null ? values[handle] : values[String(handle).toLowerCase()];
      if (clear == null) throw new Error("Zama gateway returned no value. Wait 1 minute and tap Decrypt my balance again.");
      micro = BigInt(clear);
      if (statusEl) statusEl.textContent = "Decrypted sealed takings for " + account + ". Shown for this session only, never stored on this device. Back to app shows it until this tab session ends.";
    }
    const formatted = formatTakings(micro);
    if (valueEl) valueEl.textContent = formatted + " cUSDCMock";
    try { sessionStorage.setItem("thiqapay-decrypted-balance", JSON.stringify({ value: formatted, account: account, at: Date.now() })); } catch (e) {}
    log("<b>Sealed takings decrypted: " + formatted + " cUSDCMock.</b> Only you see this number.");
    if (btn) btn.textContent = "Decrypt again";
  } catch (e) {
    const friendly = friendlyDecryptError(e);
    if (statusEl) statusEl.textContent = friendly;
    log("Decrypt: " + friendly);
    if (btn) btn.textContent = "Decrypt my balance";
  } finally {
    decryptRunning = false;
    if (btn) btn.disabled = false;
  }
};

const qs=new URLSearchParams(location.search);
if(qs.get("reference")){reference=qs.get("reference");localStorage.setItem("thiqapay-seal-reference",reference);}
if(qs.get("request")){requestId=qs.get("request");localStorage.setItem("thiqapay-seal-request",requestId);}
if(qs.get("amount"))document.getElementById("amount").value=qs.get("amount");
showReference(); if (requestId) document.getElementById("request").value = requestId;
if (qs.get("decrypt") === "1") {
  const card = document.getElementById("decrypt-card");
  const statusEl = document.getElementById("decrypt-out");
  if (card) { card.classList.add("highlight"); setTimeout(() => card.scrollIntoView({ behavior: "smooth", block: "start" }), 60); }
  if (statusEl) statusEl.textContent = "Tap Decrypt my balance. Connect wallet and sign in first, then sign the decrypt message in your wallet. Only you see your real number.";
}

updateSealConnectVisibility();
