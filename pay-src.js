// ThiqaPay customer pay bundle for customer pay mode in the one
// joined app, index.html. Customer only here: connect and sign in,
// mint and wrap the exact amount, pay sealed, check status and
// finalize proof. Merchant create and decrypt live in merchant mode.
// The merchant link and QR show the amount to pay. Anyone with
// the link can see it, the amount stays sealed on chain.
import { ethers } from "ethers";
import {
  THIQA, CTOKEN, UTOKEN, tokenAbi, erc20Abi,
  escHtml, appendSafeLog, microFromValue, formatMicro, createWalletSession,
  REQUEST_STATUSES, validateExistingRequest, validatePayableRequest
} from "./thiqa-seal-core.mjs";
import { parsePayLink } from "./pay-link.mjs";
import { verifyPayLinkSignature, validateEnteredAmount } from "./pay-link-signature.mjs";

const out = document.getElementById("cust-out");
// Progress lives on the Pay panel, so mirror the latest message to
// the Paste and Connect panels too. Errors are visible where the
// customer is standing, not hidden two panels away.
function log(msg) {
  const line = appendSafeLog(out, msg);
  const plain = line ? line.textContent : String(msg).replace(/<[^>]+>/g, "");
  for (const id of ["paste-status", "connect-status"]) {
    const el = document.getElementById(id);
    if (el) el.textContent = plain;
  }
}
function setBusy(id, busy, label) {
  const btn = document.getElementById(id);
  if (!btn) return;
  if (!btn.dataset.label) btn.dataset.label = btn.textContent;
  btn.disabled = Boolean(busy);
  btn.setAttribute("aria-disabled", busy ? "true" : "false");
  btn.textContent = busy && label ? label : btn.dataset.label;
}

const session = createWalletSession({ log, walletId: "cust-wallet", actionsId: "cust-wallet-actions", connectSelector: '.connect-wallet-btn[data-connect-scope="customer"]' });
const state = session.state;

let requestId = "";
let reference = "";
let expectedLink = { reference: "", currency: "cUSDCMock", display: "", displayCurrency: "", amount: "", merchant: "", signature: "" };
let appliedRequestId = "";
let mintRunning = false;
let payRunning = false;
let finalizeRunning = false;
let paidRequestId = "";
let statusSeq = 0;
let finalizeSeq = 0;
let activePaymentCapture = null;

function setFinalizeButton(disabled, label) {
  const btn = document.getElementById("finalize-btn");
  if (!btn) return;
  btn.disabled = Boolean(disabled);
  btn.setAttribute("aria-disabled", disabled ? "true" : "false");
  btn.textContent = label || (disabled ? "Finalizing, please wait..." : "Finalize payment");
}

function amountMicro() {
  return microFromValue(document.getElementById("amount").value);
}

function currentRequestId() {
  const value = document.getElementById("request").value.trim();
  if (!/^\d{1,20}$/.test(value)) {
    throw new Error("No Request ID yet. Paste the merchant pay link on the first panel, scan the merchant QR, or type the Request ID number here.");
  }
  return value;
}

function displayCurrencyFrom(display) {
  const match = String(display || "").trim().match(/\b(NGN|USD|USDT|BNB)$/i);
  return match ? match[1].toUpperCase() : "";
}

function expectedFor(rid) {
  if (rid !== appliedRequestId) {
    return {
      reference: document.getElementById("reference").value.trim(),
      currency: "cUSDCMock",
      display: "",
      displayCurrency: "",
      amount: "",
      merchant: "",
      signature: ""
    };
  }
  return { ...expectedLink };
}

function paymentBusy() {
  return mintRunning || payRunning;
}

function setPaymentFieldsDisabled(disabled) {
  for (const id of ["paste-link", "use-link-btn", "scan-qr-btn", "reference", "request", "amount"]) {
    const el = document.getElementById(id);
    if (el) el.disabled = Boolean(disabled);
  }
}

function restoreCapturedFields(captured) {
  if (!captured) return;
  const requestEl = document.getElementById("request");
  const referenceEl = document.getElementById("reference");
  const amountEl = document.getElementById("amount");
  if (requestEl) requestEl.value = captured.requestId;
  if (referenceEl) referenceEl.value = captured.expected.reference || "";
  if (amountEl) amountEl.value = captured.amountText;
}

async function guardPayable(captured, payerAccount) {
  const chainState = await session.readRequestState(captured.requestId);
  const checked = validatePayableRequest({
    requestId: captured.requestId,
    request: chainState.request,
    nextRequestId: chainState.nextRequestId,
    expectedReference: captured.expected.reference,
    expectedCurrency: captured.expected.currency,
    expectedDisplayCurrency: captured.expected.displayCurrency,
    payerAccount
  });
  const linkCheck = verifyPayLinkSignature({
    requestId: captured.requestId,
    reference: captured.expected.reference,
    amount: captured.expected.amount,
    currency: captured.expected.currency,
    display: captured.expected.display,
    merchant: captured.expected.merchant,
    signature: captured.expected.signature
  }, checked.merchant, ethers.verifyMessage);
  if (captured.micro != null) {
    validateEnteredAmount({
      linkMicro: captured.expected.amount ? microFromValue(captured.expected.amount) : null,
      enteredMicro: captured.micro,
      mode: checked.mode
    });
  }
  return { request: chainState.request, checked, linkCheck };
}

async function guardNotMerchant(rid, payerAccount, expected) {
  const captured = {
    requestId: rid,
    expected: expected || expectedFor(rid)
  };
  const result = await guardPayable(captured, payerAccount || state.account);
  return result.request;
}

// Show the amount to pay big at the top, and prefill the amount
// input with the exact amount from the merchant link or QR. The
// customer can still edit it, for example a partial payment where
// the merchant policy allows it.
function showAmountToPay(amount, currency, display) {
  const valueEl = document.getElementById("amount-to-pay-value");
  const detailEl = document.getElementById("amount-to-pay-detail");
  const input = document.getElementById("amount");
  if (amount) {
    if (valueEl) valueEl.textContent = amount + " " + (currency || "cUSDCMock");
    if (detailEl) {
      detailEl.textContent = (display ? "Merchant amount: " + display + ". " : "") +
        "This is the exact amount to mint and pay. Anyone with this link or QR can see the amount to pay, it stays sealed on chain and public proof is only Paid or Refunded.";
    }
    if (input) input.value = amount;
  } else {
    if (valueEl) valueEl.textContent = "Enter amount";
    if (detailEl) detailEl.textContent = "No amount in this link. Enter the amount the merchant told you on the Connect panel.";
    if (input) input.value = "";
  }
}

// Fill Request ID, reference and amount to pay from a pasted link
// or a scanned merchant QR code. The address bar keeps the amount,
// so a refresh still shows the customer what to pay.
function applyPayLink(text, sourceLabel, advance) {
  if (paymentBusy()) {
    throw new Error("A mint or payment is already running for Request " + requestId + ". Please wait for it to finish before loading another link.");
  }
  const parsed = parsePayLink(text);
  statusSeq += 1;
  finalizeSeq += 1;
  requestId = parsed.requestId;
  reference = parsed.reference;
  appliedRequestId = parsed.requestId;
  expectedLink = {
    reference: parsed.reference,
    currency: parsed.currency,
    display: parsed.display,
    displayCurrency: displayCurrencyFrom(parsed.display),
    amount: parsed.amount,
    merchant: parsed.merchant,
    signature: parsed.signature
  };
  if (paidRequestId !== requestId) paidRequestId = "";
  document.getElementById("request").value = requestId;
  document.getElementById("reference").value = reference;
  showAmountToPay(parsed.amount, parsed.currency, parsed.display);
  if (typeof window.setMode === "function") window.setMode("customer");
  const cleanParams = new URLSearchParams();
  cleanParams.set("mode", "customer");
  cleanParams.set("request", requestId);
  if (reference) cleanParams.set("reference", reference);
  if (parsed.amount) {
    cleanParams.set("amount", parsed.amount);
    cleanParams.set("currency", parsed.currency);
    if (parsed.display) cleanParams.set("display", parsed.display);
    if (parsed.merchant && parsed.signature) {
      cleanParams.set("merchant", parsed.merchant);
      cleanParams.set("sig", parsed.signature);
    }
  }
  const clean = "index.html?" + cleanParams.toString();
  try { history.replaceState(null, "", clean); } catch (e) { /* file preview */ }
  const heading = document.getElementById("pay-heading-detail");
  if (heading) {
    heading.textContent = "Paying merchant request " + requestId +
      (reference ? ", reference " + reference : "") +
      (parsed.amount
        ? ". Amount to pay: " + parsed.amount + " " + parsed.currency + ". Amount stays sealed on chain."
        : ". No amount in this link, enter the amount the merchant told you on the Connect panel.");
  }
  if (!finalizeRunning) {
    session.resetFinalize(requestId);
    setFinalizeButton(false);
  }
  if (paidRequestId === requestId) setBusy("pay-sealed-btn", true, "Paid into escrow");
  else setBusy("pay-sealed-btn", false);
  log("<b>" + escHtml(sourceLabel) + " loaded: Request " + escHtml(requestId) +
    (reference ? ", reference " + escHtml(reference) : "") + ".</b>" +
    (parsed.amount
      ? " Amount to pay: <b>" + escHtml(parsed.amount) + " " + escHtml(parsed.currency) + "</b>" +
        (parsed.display ? " (" + escHtml(parsed.display) + ")" : "") + ", filled in."
      : " No amount in this link, enter the amount the merchant told you.") +
    (parsed.signature
      ? " This link carries a merchant signature, ThiqaPay verifies it against the on-chain merchant before mint and pay."
      : " This link is unsigned. Check the full merchant wallet in the status below before paying.") +
    " Now connect your customer wallet, mint the exact amount and pay sealed.");
  window.checkPayStatus();
  if (advance && typeof window.goPayPanel === "function") window.goPayPanel(1);
  return parsed;
}

window.usePastedLink = () => {
  const input = document.getElementById("paste-link");
  if (!input.value.trim()) {
    log("Error: paste the merchant pay link in the box at the top first, then tap Use this link.");
    input.focus();
    return;
  }
  try {
    applyPayLink(input.value, "Pasted link", true);
    input.value = "";
  } catch (e) { log("Error: " + escHtml(e.message || e)); }
};

// QR scanner: rear camera plus BarcodeDetector where the browser
// has it. Video is decoded on this device only, never uploaded.
// Browsers without BarcodeDetector get a clear paste fallback.
let scanStream = null;
let scanTimer = null;
let scanning = false;
let scanStarting = false;

function setScanStatus(msg) {
  const el = document.getElementById("scan-status");
  if (el) el.textContent = msg;
}

window.stopQrScan = (quiet) => {
  scanning = false;
  if (scanTimer) { clearTimeout(scanTimer); scanTimer = null; }
  if (scanStream) {
    scanStream.getTracks().forEach((track) => track.stop());
    scanStream = null;
  }
  const video = document.getElementById("scan-video");
  if (video) video.srcObject = null;
  const box = document.getElementById("scan-box");
  if (box) box.classList.remove("open");
  const btn = document.getElementById("scan-qr-btn");
  if (btn) btn.disabled = false;
  if (!quiet) setScanStatus("Camera stopped. You can scan again, or paste the pay link in the box at the top.");
};

window.scanMerchantQr = async () => {
  if (scanning || scanStarting) return;
  if (paymentBusy()) {
    setScanStatus("A mint or payment is already running. Please wait for it to finish before scanning another QR code.");
    return;
  }
  scanStarting = true;
  if (!("BarcodeDetector" in window)) {
    setScanStatus("This browser cannot scan QR codes here. Paste the merchant pay link in the box at the top instead, it works the same.");
    log("QR scanning is not available in this browser. Paste the merchant pay link in the box above and tap Use this link.");
    const input = document.getElementById("paste-link");
    const panel = document.getElementById("panel-scan");
    if (panel) panel.scrollTo({ top: 0, behavior: "smooth" });
    if (input) input.focus();
    scanStarting = false;
    return;
  }
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    setScanStatus("No camera access in this browser. Paste the merchant pay link in the box at the top instead.");
    scanStarting = false;
    return;
  }
  let detector;
  try {
    detector = new window.BarcodeDetector({ formats: ["qr_code"] });
  } catch (e) {
    setScanStatus("This browser cannot scan QR codes here. Paste the merchant pay link in the box at the top instead, it works the same.");
    scanStarting = false;
    return;
  }
  try {
    scanStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: "environment" } },
      audio: false
    });
  } catch (e) {
    const denied = e && (e.name === "NotAllowedError" || e.name === "SecurityError");
    setScanStatus(denied
      ? "Camera permission was denied. Allow camera access to scan, or paste the merchant pay link in the box at the top instead."
      : "Camera could not start. Paste the merchant pay link in the box at the top instead.");
    log("Error: camera " + (denied ? "permission denied" : "unavailable") + ". Paste the merchant pay link and tap Use this link.");
    scanStarting = false;
    return;
  }
  const video = document.getElementById("scan-video");
  const box = document.getElementById("scan-box");
  const btn = document.getElementById("scan-qr-btn");
  video.srcObject = scanStream;
  box.classList.add("open");
  btn.disabled = true;
  scanning = true;
  scanStarting = false;
  setScanStatus("Point your camera at the merchant QR code. Video stays on this phone, never uploaded.");
  try { await video.play(); } catch (e) { /* preview still decodes */ }
  const tick = async () => {
    if (!scanning) return;
    try {
      const codes = await detector.detect(video);
      for (const code of codes || []) {
        const raw = (code.rawValue || "").trim();
        if (!raw) continue;
        try {
          // Show the scanned link right away, fill the paste box,
          // then auto-apply it: amount shows and the panel slides
          // to Connect without another tap.
          const pasteInput = document.getElementById("paste-link");
          if (pasteInput) pasteInput.value = raw;
          const scannedBox = document.getElementById("scanned-link-box");
          const scannedText = document.getElementById("scanned-link-text");
          if (scannedText) scannedText.textContent = raw;
          if (scannedBox) scannedBox.classList.add("show");
          applyPayLink(raw, "Merchant QR", true);
          window.stopQrScan(true);
          setScanStatus("Merchant QR scanned. Link shown above and loaded, now connect your customer wallet.");
          return;
        } catch (err) {
          setScanStatus(paymentBusy()
            ? "A mint or payment is already running. Please wait for it to finish before scanning another QR code."
            : "That QR code is not a ThiqaPay pay link. Point at the merchant QR code, or stop and paste the link.");
        }
      }
    } catch (e) { /* frame not ready yet, keep scanning */ }
    if (scanning) scanTimer = setTimeout(tick, 250);
  };
  tick();
};

window.addEventListener("pagehide", () => window.stopQrScan(true));

window.payConnect = async () => {
  setBusy("pay-connect-btn", true, "Connecting, check your wallet...");
  try { await session.connect(); }
  catch (e) { session.updateConnectVisibility(); log("Error: " + escHtml(e.shortMessage || e.message || e)); }
  finally { setBusy("pay-connect-btn", false); session.updateConnectVisibility(); }
};
window.paySwitchWallet = () => session.switchWallet();
window.payDisconnectWallet = () => session.disconnectWallet();

window.getTestTokens = async () => {
  if (mintRunning || payRunning) return log("Mint or payment already running. Please wait.");
  let captured = null;
  mintRunning = true;
  setBusy("mint-btn", true, "Minting exact amount, check your wallet...");
  setBusy("pay-sealed-btn", true, "Minting, please wait...");
  setPaymentFieldsDisabled(true);
  try {
    const rid = currentRequestId();
    const amountText = document.getElementById("amount").value.trim();
    const micro = amountMicro(); // Exact amount only, never double.
    captured = {
      requestId: rid,
      amountText,
      micro,
      expected: expectedFor(rid)
    };
    activePaymentCapture = captured;
    await session.ensure();
    captured.account = state.account;
    captured.signer = state.signer;
    const guarded = await guardPayable(captured, captured.account);
    log("Minting exact amount for merchant wallet <b>" + escHtml(guarded.checked.merchant) + "</b>. That recipient is fixed by the request creator and cannot be changed by switching customer wallet.");
    const usdc = new ethers.Contract(UTOKEN, erc20Abi, captured.signer);
    await session.assertAccount(captured.account);
    await session.waitTx(await usdc.mint(captured.account, captured.micro), "Mint USDCMock");
    await session.assertAccount(captured.account);
    await session.waitTx(await usdc.approve(CTOKEN, captured.micro), "Approve wrap");
    const ctoken = new ethers.Contract(CTOKEN, tokenAbi, captured.signer);
    await session.assertAccount(captured.account);
    await session.waitTx(await ctoken.wrap(captured.account, captured.micro), "Wrap to cUSDCMock");
    log("<b>Exact amount ready in customer wallet: " + escHtml(formatMicro(captured.micro)) + " cUSDCMock.</b> Now pay sealed request.");
    if (typeof window.goPayPanel === "function") window.goPayPanel(2);
  } catch (e) {
    log("Error: " + escHtml(e.shortMessage || e.message || e));
  } finally {
    mintRunning = false;
    activePaymentCapture = null;
    setPaymentFieldsDisabled(false);
    setBusy("mint-btn", false);
    if (paidRequestId && paidRequestId === requestId) {
      setBusy("pay-sealed-btn", true, "Paid into escrow");
    } else {
      setBusy("pay-sealed-btn", false);
    }
  }
};

window.paySealed = async () => {
  if (payRunning || mintRunning) return log("Mint or payment already running. Please wait.");
  let captured = null;
  payRunning = true;
  setBusy("pay-sealed-btn", true, "Paying sealed, check your wallet...");
  setBusy("mint-btn", true, "Payment running, please wait...");
  setPaymentFieldsDisabled(true);
  try {
    const rid = currentRequestId();
    const amountText = document.getElementById("amount").value.trim();
    const micro = amountMicro();
    captured = {
      requestId: rid,
      amountText,
      micro,
      expected: expectedFor(rid)
    };
    activePaymentCapture = captured;
    await session.ensure();
    captured.account = state.account;
    captured.signer = state.signer;
    captured.sdk = state.sdk;
    const guarded = await guardPayable(captured, captured.account);
    log("Paying <b>" + escHtml(formatMicro(captured.micro)) + " cUSDCMock</b> to merchant wallet <b>" +
      escHtml(guarded.checked.merchant) + "</b>, the wallet that created Request " + escHtml(captured.requestId) +
      ". Switching customer wallet cannot change that recipient.");
    log("Encrypting customer payment amount. Your wallet will pop up after encryption, please wait...");
    const enc = await captured.sdk.encrypt({ values: [{ value: captured.micro, type: "euint64" }], contractAddress: CTOKEN, userAddress: captured.account });
    await session.assertAccount(captured.account);
    const data = ethers.AbiCoder.defaultAbiCoder().encode(["uint256"], [BigInt(captured.requestId)]);
    const ctoken = new ethers.Contract(CTOKEN, tokenAbi, captured.signer);
    const tx = await ctoken.confidentialTransferAndCall(THIQA, enc.encryptedValues[0], enc.inputProof, data);
    await session.waitTx(tx, "Sealed payment to escrow");
    paidRequestId = captured.requestId;
    requestId = captured.requestId;
    if (!finalizeRunning) {
      session.resetFinalize(captured.requestId);
      setFinalizeButton(false);
    }
    log("<b>Payment escrowed, amount sealed.</b> The merchant who created this request must finalize it with the same merchant wallet in merchant mode in this same app.");
    await window.checkPayStatus();
  } catch (e) {
    log("Error: " + escHtml(e.shortMessage || e.message || e));
  } finally {
    payRunning = false;
    activePaymentCapture = null;
    setPaymentFieldsDisabled(false);
    setBusy("mint-btn", false);
    if (paidRequestId && paidRequestId === requestId) {
      setBusy("pay-sealed-btn", true, "Paid into escrow");
    } else {
      setBusy("pay-sealed-btn", false);
    }
  }
};

window.finalizeSealed = async () => {
  if (finalizeRunning) return log("Finalize already running. Please wait.");
  if (paymentBusy()) return log("Mint or payment already running. Please wait for it to finish before finalizing.");
  let rid;
  try { rid = currentRequestId(); }
  catch (e) { return log("Error: " + escHtml(e.message || e)); }
  const captured = {
    requestId: rid,
    expected: expectedFor(rid)
  };
  const seq = ++finalizeSeq;
  finalizeRunning = true;
  try {
    const status = await session.finalize(rid, function (disabled, label) {
      if (seq === finalizeSeq && requestId === captured.requestId) {
        setFinalizeButton(disabled, label);
      }
    }, captured.expected);
    if (status && seq === finalizeSeq && requestId === captured.requestId) {
      showStatus(status);
    }
  } finally {
    finalizeRunning = false;
    if (seq !== finalizeSeq || requestId !== captured.requestId) {
      setFinalizeButton(false);
    }
  }
};

function showStatus(status, req, rid, linkCheck) {
  const el = document.getElementById("pay-status");
  if (!el) return;
  const shownRequestId = rid || requestId;
  let text = "Request " + shownRequestId + " status: " + status + ". Amount stays sealed.";
  if (req) {
    const mode = Number(req[6]) === 1 ? "Accept partial payment" : "Exact only, refund if not exact";
    const merchantWallet = String(req[0] || "");
    if (merchantWallet) text += " Paying to merchant wallet " + merchantWallet + ", the wallet that created this request. That recipient cannot be changed by switching customer wallet.";
    text += " Merchant policy: " + mode + ". Quoted currency: " + req[1] + ". Settlement currency: cUSDCMock.";
    if (req[2]) text += " Reference: " + req[2] + ".";
    const payer = String(req[4] || "");
    if (payer && !/^0x0{40}$/i.test(payer)) text += " Payer wallet: " + payer + ".";
    const expiresAt = Number(req[7] || 0);
    if (expiresAt > 0) {
      text += " Expires: " + new Date(expiresAt * 1000).toLocaleString() + ".";
      if (status === "Open" && expiresAt * 1000 <= Date.now()) text += " This request has expired, do not pay it.";
      if (status === "Escrowed") text += " Escrowed: merchant must finalize, payment is not lost if finalize is delayed.";
    }
    if (linkCheck) text += linkCheck.signed
      ? " Signed pay link verified against on-chain merchant."
      : " Unsigned link: check the full merchant wallet above before paying.";
  }
  el.textContent = text;
}

// Status check reads the chain directly, no wallet needed. It shows
// policy, currency and Paid or Refunded proof, never the amount.
// A sequence number stops a slow older response overwriting the
// status for a newer pasted or typed request.
window.checkPayStatus = async () => {
  const el = document.getElementById("pay-status");
  let rid;
  try { rid = currentRequestId(); }
  catch (e) {
    if (el) el.textContent = "Could not check status yet: " + (e.message || e);
    return null;
  }
  const expected = expectedFor(rid);
  const seq = ++statusSeq;
  setBusy("check-status-btn", true, "Checking status...");
  try {
    if (el) el.textContent = "Checking request " + rid + " on BNB testnet...";
    const chainState = await session.readRequestState(rid);
    if (seq !== statusSeq || rid !== requestId) return null;
    const checked = validateExistingRequest({
      requestId: rid,
      request: chainState.request,
      nextRequestId: chainState.nextRequestId,
      expectedReference: expected.reference,
      expectedCurrency: expected.currency,
      expectedDisplayCurrency: expected.displayCurrency
    });
    const linkCheck = verifyPayLinkSignature({
      requestId: rid, reference: expected.reference, amount: expected.amount,
      currency: expected.currency, display: expected.display,
      merchant: expected.merchant, signature: expected.signature
    }, checked.merchant, ethers.verifyMessage);
    const status = REQUEST_STATUSES[checked.status] || String(checked.status);
    showStatus(status, chainState.request, rid, linkCheck);
    if ((checked.status === 2 || checked.status === 3) && !finalizeRunning) {
      setFinalizeButton(true, "Finalized");
    }
    return status;
  } catch (e) {
    if (seq !== statusSeq || rid !== requestId) return null;
    if (el) el.textContent = "Could not check status yet: " + (e.shortMessage || e.message || e);
    return null;
  } finally {
    if (seq === statusSeq) setBusy("check-status-btn", false);
  }
};

const amountInput = document.getElementById("amount");
if (amountInput) {
  amountInput.addEventListener("input", () => {
    if (paymentBusy()) {
      restoreCapturedFields(activePaymentCapture);
      return;
    }
    const valueEl = document.getElementById("amount-to-pay-value");
    const value = amountInput.value.trim();
    if (valueEl) valueEl.textContent = value ? value + " cUSDCMock" : "Enter amount";
    const detailEl = document.getElementById("amount-to-pay-detail");
    if (detailEl && value) detailEl.textContent = "You edited the amount. Mint and pay use this exact amount. Anyone with the merchant link can see the original amount to pay, it stays sealed on chain.";
  });
}
// Request ID and reference are editable for manual typing. Editing
// invalidates older status and finalize responses and resets stale
// Paid state for a different request. During mint or pay the fields
// are disabled and any programmatic edit is restored to the
// captured target. During finalize, editing does not clear the
// active lock; the old completion cannot overwrite the new request.
for (const id of ["request", "reference"]) {
  const field = document.getElementById(id);
  if (!field) continue;
  field.addEventListener("input", () => {
    if (paymentBusy()) {
      restoreCapturedFields(activePaymentCapture);
      return;
    }
    statusSeq += 1;
    finalizeSeq += 1;
    requestId = document.getElementById("request").value.trim();
    reference = document.getElementById("reference").value.trim();
    if (requestId === appliedRequestId) {
      expectedLink.reference = reference;
    }
    if (!finalizeRunning) {
      session.resetFinalize(requestId);
      setFinalizeButton(false);
    }
    if (paidRequestId && paidRequestId === requestId) {
      setBusy("pay-sealed-btn", true, "Paid into escrow");
    } else {
      setBusy("pay-sealed-btn", false);
    }
    const el = document.getElementById("pay-status");
    if (el) el.textContent = requestId
      ? "Request " + requestId + " typed. Tap Check request status to confirm it on chain before paying."
      : "No Request ID yet. Paste the merchant pay link on the first panel, or type the number here.";
  });
}
const pasteInput = document.getElementById("paste-link");
if (pasteInput) {
  pasteInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") { event.preventDefault(); window.usePastedLink(); }
  });
}
session.updateConnectVisibility();
// The merchant link and QR show the amount to pay, prefilled
// exact above. A link opened directly, pasted, or scanned all go
// through parsePayLink, which validates the display amount.
try {
  if (new URLSearchParams(location.search).get("request")) {
    applyPayLink(location.href, "Merchant link");
  } else {
    const el = document.getElementById("pay-status");
    if (el) el.textContent = "No Request ID yet. Paste the merchant pay link at the top, or scan the merchant QR code below.";
    log("Waiting for a merchant request. Paste the merchant pay link at the top, or scan the merchant QR code below.");
  }
} catch (e) {
  const el = document.getElementById("pay-status");
  if (el) el.textContent = "This merchant link could not be loaded: " + (e.message || e);
  log("Error: " + escHtml(e.message || e));
}
