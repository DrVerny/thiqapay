// ThiqaPay merchant bundle for merchant mode in the one joined app,
// index.html. Merchant create sealed request, finalize proof and
// decrypt balance live in merchant mode. The customer link and QR
// open customer pay mode in this same app and show the amount to
// pay, anyone with the link can see it, amount sealed on chain.
// Bundled with esbuild as an IIFE, merchant.js, so it adds no global
// lexical declarations next to app.js and the inline script.
import { ethers } from "ethers";
import {
  THIQA, thiqaAbi, makeReference, escHtml, microFromValue, formatMicro,
  makeSdk, REQUEST_STATUSES
} from "./thiqa-seal-core.mjs";
import { retryPublicDecrypt, isGatewayNotReadyError } from "./seal-finalize-retry.mjs";
import { isZeroHandle, formatTakings, friendlyDecryptError } from "./seal-decrypt.mjs";

let provider, signer, account, sdk;
let reference = localStorage.getItem("thiqapay-seal-reference") || makeReference();
let requestId = localStorage.getItem("thiqapay-seal-request") || "";
let finalizeRunning = false, finalizeDone = false, decryptRunning = false, createRunning = false;

function outEl() { return document.getElementById("merchant-out"); }
function log(msg) {
  const out = outEl();
  if (out) out.innerHTML += "<p>" + msg + "</p>";
}
function txLink(hash) {
  return '<a href="https://testnet.bscscan.com/tx/' + hash + '">' + hash.slice(0, 10) + "...</a>";
}
async function waitTx(tx, label) {
  log(label + " sent " + txLink(tx.hash) + " waiting...");
  const receipt = await tx.wait();
  log(label + " confirmed, block " + receipt.blockNumber);
  return receipt;
}
function showReference() {
  localStorage.setItem("thiqapay-seal-reference", reference);
  const el = document.getElementById("merchant-reference");
  if (el) el.value = reference;
}
window.merchantNewReference = () => {
  reference = makeReference();
  showReference();
  log("New reference code <b>" + reference + "</b>");
};
function setFinalizeButton(disabled, label) {
  const btn = document.getElementById("merchant-finalize-btn");
  if (!btn) return;
  btn.disabled = Boolean(disabled);
  btn.setAttribute("aria-disabled", disabled ? "true" : "false");
  btn.textContent = label || (disabled ? "Finalizing, please wait..." : "Finalize payment");
}
function resetFinalizeButton() {
  finalizeDone = false;
  if (!finalizeRunning) setFinalizeButton(false);
}

// Merchant sign in is the main app sign in. Connect wallet in the top
// bar pops the sign in message and hides once signed in. This bundle
// never signs in a second time when the main app already did.
async function ensureMerchant() {
  if (!window.ethereum) throw new Error("Install a wallet first, for example MetaMask");
  let signed = window.thiqapaySignedInAccount || null;
  if (!signed) {
    if (typeof window.connectWallet !== "function") {
      throw new Error("Tap Connect wallet and sign in first.");
    }
    await window.connectWallet();
    signed = window.thiqapaySignedInAccount || null;
    if (!signed) throw new Error("Not signed in. Tap Connect wallet and sign the sign in message to continue.");
  }
  const current = await window.ethereum.request({ method: "eth_accounts" }).catch(() => []);
  if (!current || !current[0] || current[0].toLowerCase() !== signed.toLowerCase()) {
    signer = undefined; account = undefined; sdk = undefined;
    throw new Error("Wallet account changed. Tap Connect wallet to sign in with the merchant account.");
  }
  if (!signer || !account || account.toLowerCase() !== signed.toLowerCase() || !sdk) {
    provider = new ethers.BrowserProvider(window.ethereum);
    signer = await provider.getSigner();
    account = await signer.getAddress();
    if (account.toLowerCase() !== signed.toLowerCase()) {
      throw new Error("Wallet account changed. Tap Connect wallet to sign in with the merchant account.");
    }
    sdk = makeSdk();
  }
  return account;
}

function customerPayUrl(id, ref, sealedText, displayText) {
  // The customer must see the amount to pay, so the link and QR
  // carry amount and currency, plus the original display amount
  // when known. Anyone with the link or QR can see the amount to
  // pay. The amount still stays sealed on chain, public proof is
  // only Paid or Refunded.
  const base = location.origin + location.pathname.replace(/index\.html$/, "");
  let url = base + "index.html?mode=customer&request=" + encodeURIComponent(id) + "&reference=" + encodeURIComponent(ref);
  if (sealedText && /^\d+(\.\d{1,6})?$/.test(sealedText)) {
    url += "&amount=" + encodeURIComponent(sealedText) + "&currency=cUSDCMock";
    if (displayText) url += "&display=" + encodeURIComponent(displayText);
  }
  return url;
}

function showCustomerLink(id, ref, sealedText, displayText) {
  const link = customerPayUrl(id, ref, sealedText, displayText);
  const linkEl = document.getElementById("customer-pay-link");
  if (linkEl) linkEl.innerHTML = '<a href="' + link + '">' + link + "</a>";
  const qrEl = document.getElementById("qr");
  if (qrEl) {
    qrEl.innerHTML = "";
    if (window.QRCode) new window.QRCode(qrEl, { text: link, width: 200, height: 200 });
  }
  const note = document.getElementById("customer-pay-note");
  if (note) {
    note.textContent = "Customer scans this QR or opens the link into customer pay mode in this same ThiqaPay app and sees Amount to pay: " +
      sealedText + " cUSDCMock" + (displayText ? " (" + displayText + ")" : "") +
      ". Anyone with the link or QR can see the amount to pay. The amount stays sealed on chain, public proof is only Paid or Refunded.";
  }
  return link;
}

window.merchantCreateSealed = async () => {
  if (createRunning) return log("Create already running. Please wait.");
  createRunning = true;
  const btn = document.getElementById("merchant-create-btn");
  if (btn) { btn.disabled = true; btn.textContent = "Creating, please wait..."; }
  try {
    const amount = parseFloat(document.getElementById("amt").value);
    if (!amount || amount <= 0) throw new Error("Enter an amount first.");
    const cur = document.getElementById("cur").value.split(" ")[0];
    const use = document.getElementById("use").value;
    const modeEl = document.getElementById("mode");
    const mode = modeEl.selectedIndex === 1 ? 1 : 0;
    const sealedValue = typeof window.toUsdt === "function" ? window.toUsdt(amount, cur) : amount;
    const micro = microFromValue(sealedValue);
    await ensureMerchant();
    log("Encrypting amount with Zama FHE. Your wallet will pop up after encryption, please wait and tap once only...");
    const enc = await sdk.encrypt({ values: [{ value: micro, type: "euint64" }], contractAddress: THIQA, userAddress: account });
    const thiqa = new ethers.Contract(THIQA, thiqaAbi, signer);
    const before = await thiqa.nextRequestId();
    const tx = await thiqa.createRequest(enc.encryptedValues[0], enc.inputProof, cur, reference, mode, 3600);
    await waitTx(tx, "Sealed request");
    requestId = before.toString();
    localStorage.setItem("thiqapay-seal-request", requestId);
    const reqEl = document.getElementById("merchant-request");
    if (reqEl) reqEl.value = requestId;
    resetFinalizeButton();
    const sealedText = formatMicro(micro);
    const displayText = amount + " " + cur;
    try {
      localStorage.setItem("thiqapay-seal-amount", sealedText);
      localStorage.setItem("thiqapay-seal-display", displayText);
    } catch (e) {}
    const link = showCustomerLink(requestId, reference, sealedText, displayText);
    try {
      localStorage.setItem("thiqapay-receive-draft", JSON.stringify({
        currency: document.getElementById("cur").value, use, mode: modeEl.value
      }));
    } catch (e) {}
    log("<b>Sealed request created. Reference " + escHtml(reference) + ", on-chain Request ID " + requestId + ".</b> " +
      "Customer sees Amount to pay " + sealedText + " cUSDCMock (" + escHtml(displayText) + ") in customer pay mode in this same app: " + escHtml(link) +
      " Anyone with the link or QR can see the amount to pay, it stays sealed on chain. After the customer pays, tap Finalize payment here.");
  } catch (e) {
    log("Error: " + (e.shortMessage || e.message));
  } finally {
    createRunning = false;
    if (btn) { btn.disabled = false; btn.textContent = "Create sealed request"; }
  }
};

window.merchantFinalizeSealed = async () => {
  if (finalizeRunning) return log("Finalize already running. Please wait.");
  finalizeRunning = true;
  setFinalizeButton(true);
  try {
    await ensureMerchant();
    const reqEl = document.getElementById("merchant-request");
    requestId = reqEl ? reqEl.value.trim() : requestId;
    if (!/^\d+$/.test(requestId)) {
      throw new Error("Create a sealed request first so the Request ID is filled, then finalize that same Request ID.");
    }
    const thiqa = new ethers.Contract(THIQA, thiqaAbi, signer);
    const before = await thiqa.getRequest(BigInt(requestId));
    const beforeStatus = Number(before[3]);
    if (beforeStatus === 2 || beforeStatus === 3) {
      finalizeDone = true;
      log("<b>Done. Request " + requestId + " status: " + REQUEST_STATUSES[beforeStatus] + "</b>. Amount stayed sealed.");
      return;
    }
    if (beforeStatus !== 1) {
      throw new Error("Request " + requestId + " status is " + (REQUEST_STATUSES[beforeStatus] || beforeStatus) + ", not Escrowed. Finalize works after the customer payment is escrowed.");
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
    log("<b>Done. Request " + requestId + " status: " + REQUEST_STATUSES[finalStatus] + "</b>. Amount stayed sealed.");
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

// Decrypt my balance on Home, no trip to another page. The wallet
// decrypt signature pops here, the real number shows on Home for
// this tab session only.
window.merchantDecryptTakings = async () => {
  if (decryptRunning) return;
  decryptRunning = true;
  const btn = document.getElementById("decrypt-balance-btn");
  const valueEl = document.getElementById("balance-value");
  const statusEl = document.getElementById("balance-status");
  if (btn) { btn.disabled = true; btn.textContent = "Decrypting, please wait..."; }
  try {
    if (statusEl) statusEl.textContent = "Connect wallet and sign in first if your wallet pops up.";
    await ensureMerchant();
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
      if (statusEl) statusEl.textContent = "Decrypted sealed takings for this session only, in cUSDCMock test token. Customers see the amount to pay for their own request and Paid or Refunded proof, never your total takings.";
    }
    const formatted = formatTakings(micro);
    if (valueEl) valueEl.textContent = formatted;
    try {
      sessionStorage.setItem("thiqapay-decrypted-balance",
        JSON.stringify({ value: formatted, account, at: Date.now() }));
    } catch (e) {}
    if (btn) btn.textContent = "Decrypt again";
  } catch (e) {
    if (statusEl) statusEl.textContent = friendlyDecryptError(e);
    if (btn) btn.textContent = "Decrypt my balance";
  } finally {
    decryptRunning = false;
    if (btn) btn.disabled = false;
  }
};

showReference();
if (requestId) {
  const reqEl = document.getElementById("merchant-request");
  if (reqEl) reqEl.value = requestId;
  showCustomerLink(requestId, reference,
    localStorage.getItem("thiqapay-seal-amount") || "",
    localStorage.getItem("thiqapay-seal-display") || "");
}
