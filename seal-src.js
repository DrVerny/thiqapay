import { ethers } from "ethers";
import { ZamaSDK, bscTestnet } from "@zama-fhe/sdk";
import { createConfig } from "@zama-fhe/sdk/ethers";
import { web } from "@zama-fhe/sdk/web";
import { retryPublicDecrypt, isGatewayNotReadyError } from "./seal-finalize-retry.mjs";
import { isZeroHandle, formatTakings, friendlyDecryptError } from "./seal-decrypt.mjs";
import {
  THIQA, CTOKEN, UTOKEN, thiqaAbi, tokenAbi, erc20Abi, escHtml,
  appendSafeLog, microFromValue, formatMicro, assertWalletState,
  parseCreatedRequestReceipt, validateExistingRequest, validatePayableRequest
} from "./thiqa-seal-core.mjs";
const out = document.getElementById("out");
let provider, signer, account, sdk, signedInAccount = null, requestId = localStorage.getItem("thiqapay-seal-request") || "";
let finalizeRunning = false, finalizeDone = false, decryptRunning = false;
let createRunning = false, mintRunning = false, payRunning = false;
let expectedRequestId = "", expectedReference = "";

function makeReference(){const chars="ABCDEFGHJKLMNPQRSTUVWXYZ23456789";const bytes=new Uint8Array(6);crypto.getRandomValues(bytes);return "THQ-"+Array.from(bytes,b=>chars[b%chars.length]).join("");}
let reference=localStorage.getItem("thiqapay-seal-reference")||"";
if(!/^[A-Za-z0-9][A-Za-z0-9_-]{2,63}$/.test(reference))reference=makeReference();
if(!/^\d{1,20}$/.test(requestId))requestId="";
function showReference(){localStorage.setItem("thiqapay-seal-reference",reference);document.getElementById("reference").value=reference;}
window.newReference=()=>{reference=makeReference();showReference();log("New reference code <b>"+escHtml(reference)+"</b>");};
function log(msg) { appendSafeLog(out, msg); }
function txLink(hash) { const value=String(hash||""); return /^0x[0-9a-fA-F]{64}$/.test(value) ? '<a href="https://testnet.bscscan.com/tx/' + value + '">' + value.slice(0, 10) + "...</a>" : escHtml(value); }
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
  try { await connect(); } catch (e) { updateSealConnectVisibility(); log("Error: " + escHtml(e.shortMessage || e.message || e)); }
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
  await assertWalletState(accounts[0]);
  provider = new ethers.BrowserProvider(window.ethereum);
  signer = await provider.getSigner();
  account = await signer.getAddress();
  if(!account || account.toLowerCase() !== String(accounts[0]).toLowerCase()){
    clearSealSession("Wallet account changed. Tap Connect wallet to sign in with this account.");
    throw new Error("Wallet account changed during connect. Tap Connect wallet and sign in again.");
  }
  await assertWalletState(account);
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
  await assertWalletState(account);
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
  log("Connected <b>" + escHtml(account) + "</b>. Signed in. Good to go.");
  return account;
}
async function assertSealAccount(expectedAccount) {
  if (!expectedAccount || !signedInAccount ||
      signedInAccount.toLowerCase() !== String(expectedAccount).toLowerCase()) {
    clearSealSession("Wallet account changed. Tap Connect wallet to sign in with this account.");
    throw new Error("Wallet account changed during this step. Nothing was sent for the new account. Connect and sign in again, then retry.");
  }
  try {
    return await assertWalletState(expectedAccount);
  } catch (e) {
    clearSealSession("Wallet account or network changed. Tap Connect wallet to switch to BNB testnet and sign in again.");
    throw e;
  }
}
async function ensure(expectedAccount) {
  // Signed in gate for create, mint and wrap, pay and finalize.
  // A tap on those buttons may pop the wallet, page load never does.
  if (signer && account && signedInAccount && signedInAccount.toLowerCase() === account.toLowerCase()) {
    try {
      await assertSealAccount(expectedAccount || account);
      return account;
    } catch (e) {
      if (expectedAccount) throw e;
      log("Wallet account or network changed. Connect and sign in again with the new account.");
    }
  }
  await connect();
  if (expectedAccount && account.toLowerCase() !== String(expectedAccount).toLowerCase()) {
    clearSealSession("Wallet account changed. Tap Connect wallet to sign in with this account.");
    throw new Error("Wallet account changed during this step. Nothing was sent for the new account. Connect and sign in again, then retry.");
  }
  return account;
}
function amountMicro() {
  return microFromValue(document.getElementById("amount").value);
}
function setSealFieldsDisabled(disabled) {
  for (const id of ["amount", "request", "reference", "mode"]) {
    const el = document.getElementById(id);
    if (el) el.disabled = Boolean(disabled);
  }
}
async function readSealRequestState(rid, runner) {
  const thiqa = new ethers.Contract(THIQA, thiqaAbi, runner);
  const results = await Promise.allSettled([
    thiqa.getRequest(BigInt(rid)),
    thiqa.nextRequestId()
  ]);
  if (results[0].status !== "fulfilled") throw results[0].reason;
  return {
    request: results[0].value,
    nextRequestId: results[1].status === "fulfilled" ? results[1].value : null
  };
}

window.sealConnect = async () => { try { await connect(); } catch (e) { updateSealConnectVisibility(); log("Error: " + escHtml(e.shortMessage || e.message || e)); } };

window.createSealed = async () => {
  if (createRunning || mintRunning || payRunning || finalizeRunning) return log("Another sealed step is already running. Please wait.");
  createRunning = true;
  setSealFieldsDisabled(true);
  try {
    const micro = amountMicro();
    const createdReference = reference;
    const mode = Number(document.getElementById("mode").value);
    if (mode !== 0 && mode !== 1) throw new Error("Choose a settlement policy first.");
    await ensure();
    const merchantAccount = account;
    const merchantSigner = signer;
    const merchantSdk = sdk;
    log("Encrypting amount with Zama FHE. Your wallet will pop up after encryption, please wait and tap once only...");
    const enc = await merchantSdk.encrypt({ values: [{ value: micro, type: "euint64" }], contractAddress: THIQA, userAddress: merchantAccount });
    await assertSealAccount(merchantAccount);
    const thiqa = new ethers.Contract(THIQA, thiqaAbi, merchantSigner);
    const tx = await thiqa.createRequest(enc.encryptedValues[0], enc.inputProof, "USDT", createdReference, mode, 3600);
    const receipt = await waitTx(tx, "Sealed request");
    requestId = parseCreatedRequestReceipt(receipt, {
      merchant: merchantAccount,
      reference: createdReference,
      currency: "USDT",
      mode
    });
    expectedRequestId = requestId;
    expectedReference = createdReference;
    localStorage.setItem("thiqapay-seal-request", requestId);
    document.getElementById("request").value = requestId;
    resetFinalizeButton();
    log("<b>Sealed request created. Reference " + escHtml(createdReference) + ", on-chain Request ID " + escHtml(requestId) + "</b>. Now switch your wallet to a second account, customer, tap Connect wallet and sign in again, then pay.");
  } catch (e) { log("Error: " + escHtml(e.shortMessage || e.message || e)); }
  finally { createRunning = false; setSealFieldsDisabled(false); }
};

window.getTestTokens = async () => {
  if (mintRunning || payRunning || createRunning) return log("Mint, payment or create already running. Please wait.");
  mintRunning = true;
  setSealFieldsDisabled(true);
  try {
    const rid = document.getElementById("request").value.trim();
    if (!/^\d{1,20}$/.test(rid)) throw new Error("Enter the Request ID first, then mint the exact amount.");
    const micro = amountMicro(); // Exact amount only, never double.
    const expected = rid === expectedRequestId ? expectedReference : "";
    await ensure();
    const payerAccount = account;
    const payerSigner = signer;
    const chainState = await readSealRequestState(rid, payerSigner);
    const checked = validatePayableRequest({
      requestId: rid,
      request: chainState.request,
      nextRequestId: chainState.nextRequestId,
      expectedReference: expected,
      expectedCurrency: "cUSDCMock",
      payerAccount
    });
    log("Minting exact amount for merchant wallet <b>" + escHtml(checked.merchant) + "</b>.");
    const usdc = new ethers.Contract(UTOKEN, erc20Abi, payerSigner);
    await assertSealAccount(payerAccount);
    await waitTx(await usdc.mint(payerAccount, micro), "Mint USDCMock");
    await assertSealAccount(payerAccount);
    await waitTx(await usdc.approve(CTOKEN, micro), "Approve wrap");
    const ctoken = new ethers.Contract(CTOKEN, tokenAbi, payerSigner);
    await assertSealAccount(payerAccount);
    await waitTx(await ctoken.wrap(payerAccount, micro), "Wrap to cUSDCMock");
    log("<b>Exact amount ready in customer wallet: " + escHtml(formatMicro(micro)) + " cUSDCMock.</b> Now pay sealed request.");
  } catch (e) { log("Error: " + escHtml(e.shortMessage || e.message || e)); }
  finally { mintRunning = false; setSealFieldsDisabled(false); }
};

window.paySealed = async () => {
  if (payRunning || mintRunning || createRunning) return log("Mint, payment or create already running. Please wait.");
  payRunning = true;
  setSealFieldsDisabled(true);
  try {
    const rid = document.getElementById("request").value.trim();
    if (!/^\d{1,20}$/.test(rid)) throw new Error("Enter request ID");
    const micro = amountMicro();
    const expected = rid === expectedRequestId ? expectedReference : "";
    await ensure();
    const payerAccount = account;
    const payerSigner = signer;
    const payerSdk = sdk;
    const chainState = await readSealRequestState(rid, payerSigner);
    const checked = validatePayableRequest({
      requestId: rid,
      request: chainState.request,
      nextRequestId: chainState.nextRequestId,
      expectedReference: expected,
      expectedCurrency: "cUSDCMock",
      payerAccount
    });
    log("Paying <b>" + escHtml(formatMicro(micro)) + " cUSDCMock</b> to merchant wallet <b>" + escHtml(checked.merchant) + "</b>.");
    log("Encrypting customer payment amount. Your wallet will pop up after encryption, please wait...");
    const enc = await payerSdk.encrypt({ values: [{ value: micro, type: "euint64" }], contractAddress: CTOKEN, userAddress: payerAccount });
    await assertSealAccount(payerAccount);
    const data = ethers.AbiCoder.defaultAbiCoder().encode(["uint256"], [BigInt(rid)]);
    const ctoken = new ethers.Contract(CTOKEN, tokenAbi, payerSigner);
    const tx = await ctoken.confidentialTransferAndCall(THIQA, enc.encryptedValues[0], enc.inputProof, data);
    await waitTx(tx, "Sealed payment to escrow");
    requestId = rid;
    resetFinalizeButton();
    log("<b>Payment escrowed, amount sealed.</b> Now finalize with public proof.");
  } catch (e) { log("Error: " + escHtml(e.shortMessage || e.message || e)); }
  finally { payRunning = false; setSealFieldsDisabled(false); }
};

window.finalizeSealed = async () => {
  if (finalizeRunning) return log("Finalize already running. Please wait.");
  if (createRunning || mintRunning || payRunning) return log("Another sealed step is already running. Please wait.");
  const capturedRequestId = document.getElementById("request").value.trim();
  finalizeRunning = true; setFinalizeButton(true);
  try {
    if (!/^\d{1,20}$/.test(capturedRequestId)) throw new Error("Create a sealed request first so the Request ID is filled, then finalize that same Request ID.");
    await ensure();
    const merchantAccount = account;
    const merchantSigner = signer;
    const merchantSdk = sdk;
    const thiqa = new ethers.Contract(THIQA, thiqaAbi, merchantSigner);
    const statuses = ["Open", "Escrowed", "Paid", "Refunded", "Cancelled"];
    const chainState = await readSealRequestState(capturedRequestId, merchantSigner);
    const checked = validateExistingRequest({
      requestId: capturedRequestId,
      request: chainState.request,
      nextRequestId: chainState.nextRequestId,
      expectedReference: capturedRequestId === expectedRequestId ? expectedReference : "",
      expectedCurrency: "cUSDCMock"
    });
    if (checked.merchant.toLowerCase() !== merchantAccount.toLowerCase()) {
      throw new Error("Merchant must finalize. This request was created by " + checked.merchant + ". Switch to that same merchant wallet, connect and sign in, then finalize.");
    }
    const beforeStatus = checked.status;
    if (beforeStatus === 2 || beforeStatus === 3) {
      finalizeDone = true;
      log("<b>Done. Request " + escHtml(capturedRequestId) + " status: " + statuses[beforeStatus] + "</b>. Amount stayed sealed.");
      return;
    }
    if (beforeStatus !== 1) {
      throw new Error("Request " + capturedRequestId + " status is " + (statuses[beforeStatus] || beforeStatus) + ", not Escrowed. Finalize works after the customer payment is escrowed.");
    }
    const proof = await thiqa.paymentProof(BigInt(capturedRequestId));
    log("Asking Zama KMS for settle proof, only yes or no is revealed...");
    const res = await retryPublicDecrypt(
      () => merchantSdk.decryption.decryptPublicValues([proof[0]]),
      {
        onWait: ({ attempt, delayMs }) => {
          const seconds = Math.round(delayMs / 1000);
          log("Waiting for Zama gateway to prepare the settle proof, attempt " + attempt + " was not ready yet. Payment is escrowed and safe. Do not create or pay again. Checking again in " + seconds + " seconds...");
        }
      }
    );
    const settle = Boolean(res.clearValues[proof[0]]);
    log("Settle to merchant: <b>" + settle + "</b>");
    await assertSealAccount(merchantAccount);
    const tx = await thiqa.finalizePayment(BigInt(capturedRequestId), settle, res.decryptionProof);
    await waitTx(tx, "Finalize");
    const req = await thiqa.getRequest(BigInt(capturedRequestId));
    const finalStatus = Number(req[3]);
    if (finalStatus === 2 || finalStatus === 3) finalizeDone = true;
    log("<b>Done. Request " + escHtml(capturedRequestId) + " status: " + escHtml(statuses[finalStatus] || finalStatus) + "</b>. Amount stayed sealed.");
  } catch (e) {
    if (e && (e.code === "THIQA_GATEWAY_NOT_READY" || isGatewayNotReadyError(e))) {
      log("<b>Zama gateway is still preparing the settle proof.</b> Your payment is escrowed and safe. Wait 1 minute, then tap Finalize payment again with the same Request ID " + escHtml(capturedRequestId) + ". Do not create or pay again.");
    } else {
      log("Error: " + escHtml(e.shortMessage || e.message || e));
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
    const merchantAccount = account;
    const merchantSigner = signer;
    const merchantSdk = sdk;
    await assertSealAccount(merchantAccount);
    const thiqa = new ethers.Contract(THIQA, thiqaAbi, merchantSigner);
    const handle = await thiqa.myTakings();
    let micro = 0n;
    if (isZeroHandle(handle)) {
      if (statusEl) statusEl.textContent = "No sealed takings yet for this merchant wallet. Your balance is 0.00 cUSDCMock.";
    } else {
      if (statusEl) statusEl.textContent = "Sign the decrypt message in your wallet. It only lets you see your own takings, it moves no funds.";
      await assertSealAccount(merchantAccount);
      const values = await merchantSdk.decryption.decryptValues([{ encryptedValue: handle, contractAddress: THIQA }]);
      await assertSealAccount(merchantAccount);
      const clear = values[handle] != null ? values[handle] : values[String(handle).toLowerCase()];
      if (clear == null) throw new Error("Zama gateway returned no value. Wait 1 minute and tap Decrypt my balance again.");
      micro = BigInt(clear);
      if (statusEl) statusEl.textContent = "Decrypted sealed takings for " + merchantAccount + ". Shown for this session only, never stored on this device. Back to app shows it until this tab session ends.";
    }
    const formatted = formatTakings(micro);
    if (valueEl) valueEl.textContent = formatted + " cUSDCMock";
    try { sessionStorage.setItem("thiqapay-decrypted-balance", JSON.stringify({ value: formatted, account: merchantAccount, at: Date.now() })); } catch (e) {}
    log("<b>Sealed takings decrypted: " + escHtml(formatted) + " cUSDCMock.</b> Only you see this number.");
    if (btn) btn.textContent = "Decrypt again";
  } catch (e) {
    const friendly = friendlyDecryptError(e);
    if (statusEl) statusEl.textContent = friendly;
    log("Decrypt: " + escHtml(friendly));
    if (btn) btn.textContent = "Decrypt my balance";
  } finally {
    decryptRunning = false;
    if (btn) btn.disabled = false;
  }
};

const qs=new URLSearchParams(location.search);
if(qs.get("reference")&&/^[A-Za-z0-9][A-Za-z0-9_-]{2,63}$/.test(qs.get("reference"))){reference=qs.get("reference");expectedReference=reference;localStorage.setItem("thiqapay-seal-reference",reference);}
if(qs.get("request")&&/^\d{1,20}$/.test(qs.get("request"))){requestId=qs.get("request");expectedRequestId=requestId;localStorage.setItem("thiqapay-seal-request",requestId);}
if(qs.get("amount")){try{microFromValue(qs.get("amount"));document.getElementById("amount").value=qs.get("amount");}catch(e){}}
showReference(); if (requestId) document.getElementById("request").value = requestId;
if (qs.get("decrypt") === "1") {
  const card = document.getElementById("decrypt-card");
  const statusEl = document.getElementById("decrypt-out");
  if (card) { card.classList.add("highlight"); setTimeout(() => card.scrollIntoView({ behavior: "smooth", block: "start" }), 60); }
  if (statusEl) statusEl.textContent = "Tap Decrypt my balance. Connect wallet and sign in first, then sign the decrypt message in your wallet. Only you see your real number.";
}

updateSealConnectVisibility();
