// ThiqaPay merchant bundle for merchant mode in the one joined app,
// index.html. Merchant create sealed request, finalize proof and
// decrypt balance live in merchant mode. The customer link and QR
// open customer pay mode in this same app and show the amount to
// pay, anyone with the link can see it, amount sealed on chain.
// Bundled with esbuild as an IIFE, merchant.js, so it adds no global
// lexical declarations next to app.js and the inline script.
import { ethers } from "ethers";
import {
  THIQA, CTOKEN, thiqaAbi, tokenAbi, makeReference, escHtml, appendSafeLog, microFromValue, formatMicro,
  makeSdk, REQUEST_STATUSES, BSC_TESTNET_RPC, assertWalletState,
  parseCreatedRequestReceipt, validateExistingRequest
} from "./thiqa-seal-core.mjs";
import { retryPublicDecrypt, isGatewayNotReadyError } from "./seal-finalize-retry.mjs";
import { isZeroHandle, formatTakings, friendlyDecryptError } from "./seal-decrypt.mjs";
import { payLinkSignMessage } from "./pay-link-signature.mjs";
import { validateTransfer, transferConfirmationText } from "./transfer.mjs";

let provider, signer, account, sdk;
// reference is the NEXT request reference shown in the field. The
// last created request is stored as one immutable snapshot, so its
// link can never mix a new Request ID with an old reference or
// amount after the field rotates or the page reloads.
let reference = localStorage.getItem("thiqapay-seal-reference") || "";
if (!/^[A-Za-z0-9][A-Za-z0-9_-]{2,63}$/.test(reference)) reference = makeReference();
function validCreatedSnapshot(saved) {
  if (!saved || !/^\d{1,20}$/.test(String(saved.requestId || ""))) return null;
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{2,63}$/.test(String(saved.reference || ""))) return null;
  const sealedText = String(saved.sealedText || "");
  const displayText = String(saved.displayText || "");
  if (sealedText) {
    try { microFromValue(sealedText); } catch (e) { return null; }
  }
  if (displayText && !/^[A-Za-z0-9][A-Za-z0-9 .,_-]{0,31}$/.test(displayText)) return null;
  return {
    requestId: String(saved.requestId),
    reference: String(saved.reference),
    sealedText,
    displayText,
    link: String(saved.link || "")
  };
}
let lastCreated = null;
try {
  lastCreated = validCreatedSnapshot(
    JSON.parse(localStorage.getItem("thiqapay-last-created-request") || "null")
  );
} catch (e) { lastCreated = null; }
let requestId = lastCreated ? String(lastCreated.requestId)
  : (localStorage.getItem("thiqapay-seal-request") || "");
if (!/^\d{1,20}$/.test(requestId)) requestId = "";
let finalizeRunning = false, finalizeDone = false, decryptRunning = false, createRunning = false;

function outEl() { return document.getElementById("merchant-out"); }
function log(msg) {
  appendSafeLog(outEl(), msg);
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
function showReference() {
  localStorage.setItem("thiqapay-seal-reference", reference);
  const el = document.getElementById("merchant-reference");
  if (el) el.value = reference;
  const label = document.getElementById("merchant-reference-label");
  if (label) {
    label.textContent = lastCreated && reference !== lastCreated.reference
      ? "Next reference code, auto-generated"
      : "Reference code, auto-generated";
  }
}
function freshReference(exclude) {
  let next = makeReference();
  while (next === exclude || next === reference ||
    (lastCreated && next === lastCreated.reference)) {
    next = makeReference();
  }
  return next;
}
function rotateReference(exclude) {
  reference = freshReference(exclude);
  showReference();
  return reference;
}
window.merchantNewReference = () => {
  rotateReference(reference);
  log("New reference code <b>" + escHtml(reference) + "</b>");
};
// If the merchant changes amount or policy after a create and the
// field somehow still shows that created reference, rotate it so
// the next request never reuses it.
for (const id of ["amt", "cur", "use", "mode"]) {
  const field = document.getElementById(id);
  if (!field) continue;
  const onChange = () => {
    if (lastCreated && reference === lastCreated.reference) rotateReference(reference);
  };
  field.addEventListener("input", onChange);
  field.addEventListener("change", onChange);
}
function setFinalizeButton(disabled, label) {
  const btn = document.getElementById("merchant-finalize-btn");
  if (!btn) return;
  btn.disabled = Boolean(disabled);
  btn.setAttribute("aria-disabled", disabled ? "true" : "false");
  btn.textContent = label || (disabled ? "Finalizing, please wait..." : "Finalize payment");
}
function resetFinalizeButton() {
  if (finalizeRunning) return;
  finalizeDone = false;
  setFinalizeButton(false);
}

// Merchant sign in is the main app sign in. Connect wallet in the top
// bar pops the sign in message and hides once signed in. This bundle
// never signs in a second time when the main app already did.
async function assertMerchantAccount(expectedAccount) {
  const signed = window.thiqapaySignedInAccount || null;
  if (!signed || !expectedAccount ||
      signed.toLowerCase() !== String(expectedAccount).toLowerCase()) {
    signer = undefined; account = undefined; sdk = undefined;
    throw new Error("Wallet account changed during this step. Nothing was sent for the new account. Tap Connect wallet and sign in again, then retry.");
  }
  try {
    return await assertWalletState(expectedAccount);
  } catch (e) {
    signer = undefined; account = undefined; sdk = undefined;
    throw e;
  }
}

async function ensureMerchant(expectedAccount) {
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
  if (expectedAccount &&
      signed.toLowerCase() !== String(expectedAccount).toLowerCase()) {
    signer = undefined; account = undefined; sdk = undefined;
    throw new Error("Wallet account changed during this step. Nothing was sent for the new account. Tap Connect wallet and sign in again, then retry.");
  }
  await assertWalletState(signed);
  if (!signer || !account || account.toLowerCase() !== signed.toLowerCase() || !sdk) {
    provider = new ethers.BrowserProvider(window.ethereum);
    signer = await provider.getSigner();
    account = await signer.getAddress();
    if (!account || account.toLowerCase() !== signed.toLowerCase()) {
      signer = undefined; account = undefined; sdk = undefined;
      throw new Error("Wallet account changed. Tap Connect wallet to sign in with the merchant account.");
    }
    sdk = makeSdk();
  }
  await assertMerchantAccount(signed);
  return account;
}

let pendingLinkAuth = null;
function customerPayUrl(id, ref, sealedText, displayText) {
  // The customer must see the amount to pay, so the link and QR
  // carry amount and currency, plus the original display amount
  // when known. Anyone with the link or QR can see the amount to
  // pay. The amount still stays sealed on chain, public proof is
  // only Paid or Refunded.
  const base = location.origin + location.pathname.replace(/index\.html$/, "");
  const url = new URL(base + "index.html");
  url.searchParams.set("mode", "customer");
  url.searchParams.set("request", String(id));
  url.searchParams.set("reference", String(ref));
  if (sealedText && /^\d+(\.\d{1,6})?$/.test(sealedText)) {
    url.searchParams.set("amount", sealedText);
    url.searchParams.set("currency", "cUSDCMock");
    if (displayText) url.searchParams.set("display", displayText);
    const auth = pendingLinkAuth;
    if (auth && auth.requestId === String(id) && auth.reference === String(ref) &&
        auth.amount === sealedText && auth.display === (displayText || "")) {
      url.searchParams.set("merchant", auth.merchant);
      url.searchParams.set("sig", auth.signature);
    }
  }
  return url.toString();
}

let shownCustomerLink = "";
window.merchantCopyCustomerLink = async () => {
  const status = document.getElementById("copy-customer-link-status");
  if (!shownCustomerLink) {
    if (status) status.textContent = "Create a sealed request first, then copy the customer link.";
    return;
  }
  try {
    await navigator.clipboard.writeText(shownCustomerLink);
    if (status) status.textContent = "Customer link copied. Send it to the customer, it shows the amount to pay.";
  } catch (e) {
    if (status) status.textContent = "Copy did not work in this browser. Long press the link above to copy it.";
  }
};

function showCustomerLink(id, ref, sealedText, displayText) {
  const link = customerPayUrl(id, ref, sealedText, displayText);
  shownCustomerLink = link;
  const copyBtn = document.getElementById("copy-customer-link-btn");
  if (copyBtn) copyBtn.style.display = "block";
  const linkEl = document.getElementById("customer-pay-link");
  if (linkEl) {
    // DOM anchor with textContent, never innerHTML: in HTML text
    // the sequence &currency is read as the &curren entity plus
    // cy, so a copied link came out with the currency sign in it.
    const anchor = document.createElement("a");
    anchor.href = link;
    anchor.textContent = link;
    linkEl.replaceChildren(anchor);
  }
  const qrEl = document.getElementById("qr");
  if (qrEl) {
    qrEl.replaceChildren();
    if (window.QRCode) new window.QRCode(qrEl, { text: link, width: 200, height: 200 });
  }
  const note = document.getElementById("customer-pay-note");
  if (note) {
    note.textContent = "Customer scans this QR or opens the link into customer pay mode in this same ThiqaPay app and sees Amount to pay: " +
      sealedText + " cUSDCMock" + (displayText ? " (" + displayText + ")" : "") +
      ". Anyone with the link or QR can see the amount to pay. The amount stays sealed on chain, public proof is only Paid or Refunded." +
      (pendingLinkAuth ? " This link is signed by your merchant wallet." : " This link is unsigned, customer must check your full merchant wallet.");
  }
  return link;
}

window.merchantCreateSealed = async () => {
  if (createRunning) return log("Create already running. Please wait.");
  if (finalizeRunning) return log("Finalize already running. Please wait for it to finish before creating another request.");
  createRunning = true;
  const btn = document.getElementById("merchant-create-btn");
  if (btn) { btn.disabled = true; btn.dataset.busy = "1"; btn.textContent = "Creating, please wait..."; }
  try {
    // Capture every form value before wallet or encryption waits.
    // Editing the form during the pending step cannot retarget the
    // request, its reference, policy or customer link.
    const amountText = document.getElementById("amt").value;
    const cur = document.getElementById("cur").value.split(" ")[0];
    const currencyValue = document.getElementById("cur").value;
    const use = document.getElementById("use").value;
    const modeEl = document.getElementById("mode");
    const mode = modeEl.selectedIndex === 1 ? 1 : 0;
    const modeValue = modeEl.value;
    if (typeof window.sealedMicroFromAmount !== "function") {
      throw new Error("Amount checker is still loading. Wait a moment and try again.");
    }
    const micro = window.sealedMicroFromAmount(amountText, cur);
    const createdReference = reference;
    await ensureMerchant();
    const merchantAccount = account;
    const merchantSigner = signer;
    const merchantSdk = sdk;
    log("Encrypting amount with Zama FHE. Your wallet will pop up after encryption, please wait and tap once only...");
    const enc = await merchantSdk.encrypt({ values: [{ value: micro, type: "euint64" }], contractAddress: THIQA, userAddress: merchantAccount });
    await assertMerchantAccount(merchantAccount);
    const thiqa = new ethers.Contract(THIQA, CTOKEN, thiqaAbi, tokenAbi, merchantSigner);
    const tx = await thiqa.createRequest(enc.encryptedValues[0], enc.inputProof, cur, createdReference, mode, 3600);
    const receipt = await waitTx(tx, "Sealed request");
    // Only the confirmed event proves which Request ID this create
    // received. Build and persist the customer link after this
    // verification, never from a pre-transaction counter read.
    const createdRequestId = parseCreatedRequestReceipt(receipt, {
      merchant: merchantAccount,
      reference: createdReference,
      currency: cur,
      mode
    });
    requestId = createdRequestId;
    localStorage.setItem("thiqapay-seal-request", requestId);
    const reqEl = document.getElementById("merchant-request");
    if (reqEl) reqEl.value = requestId;
    resetFinalizeButton();
    const sealedText = formatMicro(micro);
    const displayText = amountText + " " + cur;
    pendingLinkAuth = null;
    try {
      log("Sign the pay link message in your wallet. It proves you created this link and moves no funds. Changing the amount or merchant in the link will break it.");
      await assertMerchantAccount(merchantAccount);
      const signature = await merchantSigner.signMessage(payLinkSignMessage({
        requestId, reference: createdReference, amount: sealedText,
        currency: "cUSDCMock", display: displayText, merchant: merchantAccount
      }));
      if (/^0x[0-9a-fA-F]{130}$/.test(String(signature || ""))) {
        pendingLinkAuth = { requestId: String(requestId), reference: createdReference,
          amount: sealedText, display: displayText, merchant: merchantAccount, signature };
      }
    } catch (e) {
      log("Pay link signature was not completed, so this link is unsigned. The customer app will warn them to check your full merchant wallet. You can still share the link or QR.");
    }
    const link = showCustomerLink(requestId, createdReference, sealedText, displayText);
    // Immutable snapshot of exactly this created request. Reloads
    // restore this link as-is, never rebuilt from the next
    // reference field or a later amount.
    lastCreated = { requestId, reference: createdReference, sealedText, displayText, link };
    try {
      localStorage.setItem("thiqapay-last-created-request", JSON.stringify(lastCreated));
      localStorage.setItem("thiqapay-seal-amount", sealedText);
      localStorage.setItem("thiqapay-seal-display", displayText);
    } catch (e) {}
    // Fresh reference ready for the next request.
    rotateReference(createdReference);
    try {
      localStorage.setItem("thiqapay-receive-draft", JSON.stringify({
        currency: currencyValue, use, mode: modeValue
      }));
    } catch (e) {}
    log("<b>Sealed request created. Reference " + escHtml(createdReference) + ", on-chain Request ID " + escHtml(requestId) + ".</b> " +
      "Customer sees Amount to pay " + escHtml(sealedText) + " cUSDCMock (" + escHtml(displayText) + ") in customer pay mode in this same app: " + escHtml(link) +
      " Anyone with the link or QR can see the amount to pay, it stays sealed on chain. After the customer pays, tap Finalize payment here. " +
      "A fresh reference " + escHtml(reference) + " is ready for your next request.");
  } catch (e) {
    log("Error: " + escHtml(e.shortMessage || e.message || e));
  } finally {
    createRunning = false;
    if (btn) { btn.disabled = false; delete btn.dataset.busy; btn.textContent = "Create sealed request"; }
    if (typeof window.updateReceivePreview === "function") window.updateReceivePreview();
  }
};

window.merchantFinalizeSealed = async () => {
  if (finalizeRunning) return log("Finalize already running. Please wait.");
  if (createRunning) return log("Create already running. Please wait for it to finish before finalizing.");
  const reqEl = document.getElementById("merchant-request");
  const capturedRequestId = (reqEl ? reqEl.value.trim() : requestId).trim();
  finalizeRunning = true;
  setFinalizeButton(true);
  try {
    if (!/^\d{1,20}$/.test(capturedRequestId)) {
      throw new Error("Create a sealed request first so the Request ID is filled, then finalize that same Request ID.");
    }
    await ensureMerchant();
    const merchantAccount = account;
    const merchantSigner = signer;
    const merchantSdk = sdk;
    const thiqa = new ethers.Contract(THIQA, CTOKEN, thiqaAbi, tokenAbi, merchantSigner);
    const readThiqa = new ethers.Contract(THIQA, CTOKEN, thiqaAbi, tokenAbi, new ethers.JsonRpcProvider(BSC_TESTNET_RPC));
    const results = await Promise.allSettled([
      readThiqa.getRequest(BigInt(capturedRequestId)),
      readThiqa.nextRequestId()
    ]);
    if (results[0].status !== "fulfilled") throw results[0].reason;
    const before = results[0].value;
    const nextRequestId = results[1].status === "fulfilled" ? results[1].value : null;
    const checked = validateExistingRequest({
      requestId: capturedRequestId,
      request: before,
      nextRequestId
    });
    const creatorWallet = checked.merchant;
    if (creatorWallet.toLowerCase() !== merchantAccount.toLowerCase()) {
      throw new Error("Wrong merchant wallet. This request was created by " +
        creatorWallet +
        ". Switch back to that same merchant wallet, connect and sign in, then finalize. A different wallet cannot finalize it in ThiqaPay.");
    }
    const beforeStatus = Number(before[3]);
    if (beforeStatus === 2 || beforeStatus === 3) {
      finalizeDone = true;
      log("<b>Done. Request " + escHtml(capturedRequestId) + " status: " + REQUEST_STATUSES[beforeStatus] + "</b>. Amount stayed sealed.");
      return;
    }
    if (beforeStatus !== 1) {
      throw new Error("Request " + capturedRequestId + " status is " + (REQUEST_STATUSES[beforeStatus] || beforeStatus) + ", not Escrowed. Finalize works after the customer payment is escrowed.");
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
    await assertMerchantAccount(merchantAccount);
    const tx = await thiqa.finalizePayment(BigInt(capturedRequestId), settle, res.decryptionProof);
    await waitTx(tx, "Finalize");
    const req = await thiqa.getRequest(BigInt(capturedRequestId));
    const finalStatus = Number(req[3]);
    if (finalStatus === 2 || finalStatus === 3) finalizeDone = true;
    log("<b>Done. Request " + escHtml(capturedRequestId) + " status: " + escHtml(REQUEST_STATUSES[finalStatus] || finalStatus) + "</b>. Amount stayed sealed.");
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
    const merchantAccount = account;
    const merchantSigner = signer;
    const merchantSdk = sdk;
    await assertMerchantAccount(merchantAccount);
    const thiqa = new ethers.Contract(THIQA, CTOKEN, thiqaAbi, tokenAbi, merchantSigner);
    const handle = await thiqa.myTakings();
    let micro = 0n;
    if (isZeroHandle(handle)) {
      if (statusEl) statusEl.textContent = "No sealed takings yet for this merchant wallet on BNB chain. Your balance is 0.00 cUSDCMock.";
    } else {
      if (statusEl) statusEl.textContent = "Sign the decrypt message in your wallet. It only lets you see your own takings, it moves no funds.";
      await assertMerchantAccount(merchantAccount);
      const values = await merchantSdk.decryption.decryptValues([{ encryptedValue: handle, contractAddress: THIQA }]);
      await assertMerchantAccount(merchantAccount);
      const clear = values[handle] != null ? values[handle] : values[String(handle).toLowerCase()];
      if (clear == null) throw new Error("Zama gateway returned no value. Wait 1 minute and tap Decrypt my balance again.");
      micro = BigInt(clear);
      if (statusEl) statusEl.textContent = "Decrypted from on-chain handle for this session only, in cUSDCMock test token. Tap the eye to hide or show it freely. Customers see the amount to pay for their own request and Paid or Refunded proof, never your total takings.";
    }
    const formatted = formatTakings(micro);
    if (valueEl) valueEl.textContent = formatted;
    try {
      sessionStorage.setItem("thiqapay-decrypted-balance",
        JSON.stringify({ value: formatted, account: merchantAccount, handle: String(handle), contract: THIQA, at: Date.now() }));
    } catch (e) {}
    if (btn) btn.textContent = "Decrypt again";
    if (typeof updateBalancePrivacyControls === "function") updateBalancePrivacyControls();
    if (typeof updateBalanceChainProof === "function") updateBalanceChainProof({ handle: String(handle) });
  } catch (e) {
    if (statusEl) statusEl.textContent = friendlyDecryptError(e);
    if (btn) btn.textContent = "Decrypt my balance";
  } finally {
    decryptRunning = false;
    if (btn) btn.disabled = false;
  }
};

// Restore the last created request exactly as created. Legacy
// saves from before the snapshot existed are frozen into a
// snapshot once, then the next reference rotates away from it.
if (!lastCreated && requestId) {
  lastCreated = validCreatedSnapshot({
    requestId,
    reference,
    sealedText: localStorage.getItem("thiqapay-seal-amount") || "",
    displayText: localStorage.getItem("thiqapay-seal-display") || ""
  });
  if (lastCreated) {
    lastCreated.link = customerPayUrl(lastCreated.requestId, lastCreated.reference,
      lastCreated.sealedText, lastCreated.displayText);
    try { localStorage.setItem("thiqapay-last-created-request", JSON.stringify(lastCreated)); } catch (e) {}
  }
}
if (lastCreated && reference === lastCreated.reference) rotateReference(reference);
showReference();
if (lastCreated) {
  try {
    const saved = new URL(lastCreated.link || "");
    const m = saved.searchParams.get("merchant") || "";
    const s = saved.searchParams.get("sig") || "";
    if (/^0x[0-9a-fA-F]{40}$/.test(m) && /^0x[0-9a-fA-F]{130}$/.test(s)) {
      pendingLinkAuth = { requestId: String(lastCreated.requestId), reference: lastCreated.reference,
        amount: lastCreated.sealedText || "", display: lastCreated.displayText || "",
        merchant: m, signature: s };
    }
  } catch (e) { /* legacy unsigned snapshot */ }
  requestId = String(lastCreated.requestId);
  const reqEl = document.getElementById("merchant-request");
  if (reqEl) reqEl.value = requestId;
  showCustomerLink(lastCreated.requestId, lastCreated.reference,
    lastCreated.sealedText || "", lastCreated.displayText || "");
}

// Transfer from ThiqaPay balance. Finalize sends settled cUSDCMock
// to the merchant confidential token balance. Sealed takings is a
// cumulative total in ThiqaPay contract, not spendable twice.
// Connected merchant wallet signs and pays gas, money leaves the
// confidential token balance, amount stays sealed on chain.
let transferRunning = false;
window.merchantTransferFromBalance = async () => {
  if (transferRunning) return;
  const out = document.getElementById("transfer-out");
  const btn = document.getElementById("transfer-btn");
  const destEl = document.getElementById("transfer-destination");
  const amountEl = document.getElementById("transfer-amount");
  const confirmEl = document.getElementById("transfer-confirm");
  // Capture fields before any wallet wait. Editing during pending
  // transfer cannot retarget destination or amount.
  const capturedDestination = destEl ? destEl.value : "";
  const capturedAmount = amountEl ? amountEl.value : "";
  const capturedConfirm = Boolean(confirmEl && confirmEl.checked);
  transferRunning = true;
  const fields = [destEl, amountEl, confirmEl, btn].filter(Boolean);
  fields.forEach((el) => { el.disabled = true; });
  if (btn) btn.textContent = "Transferring, please wait...";
  const say = (msg) => { if (out) out.textContent = msg; };
  try {
    if (!capturedConfirm) throw new Error("Tick the box confirming you checked the full destination address first.");
    // Validate shape before wallet popup.
    validateTransfer({ destination: capturedDestination, amountText: capturedAmount, fromAccount: null });
    say("Connect wallet and sign in if your wallet pops up. Your wallet signs and pays gas, money leaves your ThiqaPay balance.");
    await ensureMerchant();
    const merchantAccount = account;
    const merchantSigner = signer;
    const merchantSdk = sdk;
    const checked = validateTransfer({ destination: capturedDestination, amountText: capturedAmount, fromAccount: merchantAccount });
    if (!window.confirm(transferConfirmationText({ to: checked.to, micro: checked.micro, fromAccount: merchantAccount }))) {
      say("Transfer cancelled. Nothing was sent.");
      return;
    }
    // ERC-7984 can move less than requested on short balance instead
    // of reverting, so decrypt spendable token balance first and
    // stop if it cannot cover the exact amount.
    const tokenRead = new ethers.Contract(CTOKEN, tokenAbi, new ethers.JsonRpcProvider(BSC_TESTNET_RPC));
    const balanceHandle = await tokenRead.confidentialBalanceOf(merchantAccount);
    let spendable = 0n;
    if (!isZeroHandle(balanceHandle)) {
      say("Sign the decrypt message to check spendable ThiqaPay balance. It moves no funds.");
      await assertMerchantAccount(merchantAccount);
      const values = await merchantSdk.decryption.decryptValues([{ encryptedValue: balanceHandle, contractAddress: CTOKEN }]);
      await assertMerchantAccount(merchantAccount);
      const clear = values[balanceHandle] != null ? values[balanceHandle] : values[String(balanceHandle).toLowerCase()];
      if (clear == null) throw new Error("Zama gateway returned no balance value. Wait 1 minute and try again. Nothing was sent.");
      spendable = BigInt(clear);
    }
    validateTransfer({ destination: checked.to, amountText: checked.amountText, fromAccount: merchantAccount, spendableMicro: spendable });
    say("Encrypting transfer amount with Zama FHE. Wallet will pop up to sign the transfer and pay gas, tap once only...");
    const enc = await merchantSdk.encrypt({ values: [{ value: checked.micro, type: "euint64" }], contractAddress: CTOKEN, userAddress: merchantAccount });
    await assertMerchantAccount(merchantAccount);
    const token = new ethers.Contract(CTOKEN, tokenAbi, merchantSigner);
    const tx = await token.confidentialTransfer(checked.to, enc.encryptedValues[0], enc.inputProof);
    say("Transfer sent " + tx.hash + " waiting for confirmation. Do not tap again.");
    const receipt = await tx.wait();
    if (!receipt || receipt.status !== 1) throw new Error("Transfer transaction did not confirm. Check BscScan testnet before trying again, do not resend blindly.");
    say("Transferred " + checked.amountText + " cUSDCMock from your ThiqaPay balance to " + checked.to + ". Transaction " + tx.hash + ". Amount stayed sealed. Sealed takings total is cumulative and does not go down, spendable balance does.");
    if (typeof window.saveHistory === "function") {
      window.saveHistory({ type: "Transfer from ThiqaPay balance", amount: Number(checked.amountText), currency: "cUSDCMock", use: "to wallet ending " + checked.to.slice(-4), mode: "Merchant transfer", id: tx.hash, status: "Transferred on BNB testnet, amount sealed" });
    }
    if (confirmEl) confirmEl.checked = false;
  } catch (e) {
    say("Error: " + (e.shortMessage || e.message || e));
  } finally {
    transferRunning = false;
    fields.forEach((el) => { el.disabled = false; });
    if (btn) btn.textContent = "Transfer from ThiqaPay balance";
  }
};
