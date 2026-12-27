// ThiqaPay customer pay bundle for customer pay mode in the one
// joined app, index.html. Customer only here: connect and sign in,
// mint and wrap the exact amount, pay sealed, check status and
// finalize proof. Merchant create and decrypt live in merchant mode.
// The merchant link and QR show the amount to pay. Anyone with
// the link can see it, the amount stays sealed on chain.
import { ethers } from "ethers";
import {
  THIQA, CTOKEN, UTOKEN, thiqaAbi, tokenAbi, erc20Abi,
  escHtml, microFromValue, formatMicro, createWalletSession, REQUEST_STATUSES
} from "./thiqa-seal-core.mjs";
import { parsePayLink } from "./pay-link.mjs";

const out = document.getElementById("cust-out");
// Progress lives on the Pay panel, so mirror the latest message to
// the Paste and Connect panels too. Errors are visible where the
// customer is standing, not hidden two panels away.
function log(msg) {
  out.innerHTML += "<p>" + msg + "</p>";
  const plain = String(msg).replace(/<[^>]+>/g, "");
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
  if (!/^\d+$/.test(value)) {
    throw new Error("No Request ID yet. Paste the merchant pay link on the first panel, scan the merchant QR, or type the Request ID number here.");
  }
  return value;
}

async function guardNotMerchant(rid) {
  const req = await session.readRequest(rid);
  const statusNum = Number(req[3]);
  if (statusNum !== 0) {
    const status = REQUEST_STATUSES[statusNum] || String(statusNum);
    throw new Error("Request " + rid + " is " + status + ", not Open, so it cannot be paid again. Do not retry this link. Merchant should create a fresh sealed request and send the new link or QR.");
  }
  if (Number(req[7]) > 0 && Number(req[7]) * 1000 < Date.now()) {
    throw new Error("Request " + rid + " has expired, so it cannot be paid. Merchant should create a fresh sealed request and send the new link or QR.");
  }
  if (req[0].toLowerCase() === state.account.toLowerCase()) {
    throw new Error("This is the merchant wallet for this request. Switch your wallet to the customer account, tap Connect wallet and sign in again. Merchant cannot pay self.");
  }
  return req;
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
  const parsed = parsePayLink(text);
  requestId = parsed.requestId;
  reference = parsed.reference;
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
  setFinalizeButton(false);
  setBusy("pay-sealed-btn", false);
  session.resetFinalize();
  log("<b>" + sourceLabel + " loaded: Request " + escHtml(requestId) +
    (reference ? ", reference " + escHtml(reference) : "") + ".</b>" +
    (parsed.amount
      ? " Amount to pay: <b>" + escHtml(parsed.amount) + " " + escHtml(parsed.currency) + "</b>" +
        (parsed.display ? " (" + escHtml(parsed.display) + ")" : "") + ", filled in."
      : " No amount in this link, enter the amount the merchant told you.") +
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
  } catch (e) { log("Error: " + e.message); }
};

// QR scanner: rear camera plus BarcodeDetector where the browser
// has it. Video is decoded on this device only, never uploaded.
// Browsers without BarcodeDetector get a clear paste fallback.
let scanStream = null;
let scanTimer = null;
let scanning = false;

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
  if (scanning) return;
  if (!("BarcodeDetector" in window)) {
    setScanStatus("This browser cannot scan QR codes here. Paste the merchant pay link in the box at the top instead, it works the same.");
    log("QR scanning is not available in this browser. Paste the merchant pay link in the box above and tap Use this link.");
    const input = document.getElementById("paste-link");
    const panel = document.getElementById("panel-scan");
    if (panel) panel.scrollTo({ top: 0, behavior: "smooth" });
    if (input) input.focus();
    return;
  }
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    setScanStatus("No camera access in this browser. Paste the merchant pay link in the box at the top instead.");
    return;
  }
  let detector;
  try {
    detector = new window.BarcodeDetector({ formats: ["qr_code"] });
  } catch (e) {
    setScanStatus("This browser cannot scan QR codes here. Paste the merchant pay link in the box at the top instead, it works the same.");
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
    return;
  }
  const video = document.getElementById("scan-video");
  const box = document.getElementById("scan-box");
  const btn = document.getElementById("scan-qr-btn");
  video.srcObject = scanStream;
  box.classList.add("open");
  btn.disabled = true;
  scanning = true;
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
          setScanStatus("That QR code is not a ThiqaPay pay link. Point at the merchant QR code, or stop and paste the link.");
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
  catch (e) { session.updateConnectVisibility(); log("Error: " + (e.shortMessage || e.message)); }
  finally { setBusy("pay-connect-btn", false); session.updateConnectVisibility(); }
};
window.paySwitchWallet = () => session.switchWallet();
window.payDisconnectWallet = () => session.disconnectWallet();

window.getTestTokens = async () => {
  setBusy("mint-btn", true, "Minting exact amount, check your wallet...");
  try {
    await session.ensure();
    const rid = currentRequestId();
    await guardNotMerchant(rid);
    const micro = amountMicro(); // Exact amount only, never double.
    const usdc = new ethers.Contract(UTOKEN, erc20Abi, state.signer);
    await session.waitTx(await usdc.mint(state.account, micro), "Mint USDCMock");
    await session.waitTx(await usdc.approve(CTOKEN, micro), "Approve wrap");
    const ctoken = new ethers.Contract(CTOKEN, tokenAbi, state.signer);
    await session.waitTx(await ctoken.wrap(state.account, micro), "Wrap to cUSDCMock");
    log("<b>Exact amount ready in customer wallet: " + formatMicro(micro) + " cUSDCMock.</b> Now pay sealed request.");
    if (typeof window.goPayPanel === "function") window.goPayPanel(2);
  } catch (e) { log("Error: " + (e.shortMessage || e.message)); }
  finally { setBusy("mint-btn", false); }
};

window.paySealed = async () => {
  setBusy("pay-sealed-btn", true, "Paying sealed, check your wallet...");
  try {
    await session.ensure();
    requestId = currentRequestId();
    await guardNotMerchant(requestId);
    const micro = amountMicro();
    log("Encrypting customer payment amount. Your wallet will pop up after encryption, please wait...");
    const enc = await state.sdk.encrypt({ values: [{ value: micro, type: "euint64" }], contractAddress: CTOKEN, userAddress: state.account });
    const data = ethers.AbiCoder.defaultAbiCoder().encode(["uint256"], [BigInt(requestId)]);
    const ctoken = new ethers.Contract(CTOKEN, tokenAbi, state.signer);
    const tx = await ctoken.confidentialTransferAndCall(THIQA, enc.encryptedValues[0], enc.inputProof, data);
    await session.waitTx(tx, "Sealed payment to escrow");
    session.resetFinalize();
    setFinalizeButton(false);
    log("<b>Payment escrowed, amount sealed.</b> The merchant who created this request must finalize it with the same merchant wallet in merchant mode in this same app.");
    await window.checkPayStatus();
    setBusy("pay-sealed-btn", true, "Paid into escrow");
  } catch (e) {
    log("Error: " + (e.shortMessage || e.message));
    setBusy("pay-sealed-btn", false);
  }
};

window.finalizeSealed = async () => {
  let rid;
  try { rid = currentRequestId(); }
  catch (e) { return log("Error: " + e.message); }
  const status = await session.finalize(rid, setFinalizeButton);
  if (status) showStatus(status);
};

function showStatus(status, req) {
  const el = document.getElementById("pay-status");
  if (!el) return;
  let text = "Request " + requestId + " status: " + status + ". Amount stays sealed.";
  if (req) {
    const mode = Number(req[6]) === 1 ? "Accept partial payment" : "Exact only, refund if not exact";
    const merchantWallet = String(req[0] || "");
    if (merchantWallet) text += " Paying to merchant wallet " + merchantWallet.slice(0, 6) + "..." + merchantWallet.slice(-4) + ", the wallet that created this request. That recipient cannot be changed by switching customer wallet.";
    text += " Merchant policy: " + mode + ". Currency: " + req[1] + ".";
    if (req[2]) text += " Reference: " + req[2] + ".";
  }
  el.textContent = text;
}

// Status check reads the chain directly, no wallet needed. It shows
// policy, currency and Paid or Refunded proof, never the amount.
window.checkPayStatus = async () => {
  const el = document.getElementById("pay-status");
  setBusy("check-status-btn", true, "Checking status...");
  try {
    requestId = currentRequestId();
    if (el) el.textContent = "Checking request " + requestId + " on BNB testnet...";
    const req = await session.readRequest(requestId);
    const status = REQUEST_STATUSES[Number(req[3])] || String(req[3]);
    showStatus(status, req);
    if (Number(req[3]) === 2 || Number(req[3]) === 3) setFinalizeButton(true, "Finalized");
    return status;
  } catch (e) {
    if (el) el.textContent = "Could not check status yet: " + (e.shortMessage || e.message);
    return null;
  } finally { setBusy("check-status-btn", false); }
};

const amountInput = document.getElementById("amount");
if (amountInput) {
  amountInput.addEventListener("input", () => {
    const valueEl = document.getElementById("amount-to-pay-value");
    const value = amountInput.value.trim();
    if (valueEl) valueEl.textContent = value ? value + " cUSDCMock" : "Enter amount";
    const detailEl = document.getElementById("amount-to-pay-detail");
    if (detailEl && value) detailEl.textContent = "You edited the amount. Mint and pay use this exact amount. Anyone with the merchant link can see the original amount to pay, it stays sealed on chain.";
  });
}
// Request ID and reference are editable for manual typing. Editing
// resets finalize and the pay button, so a stale Paid state from a
// previous request can never block or confuse the new one.
for (const id of ["request", "reference"]) {
  const field = document.getElementById(id);
  if (!field) continue;
  field.addEventListener("input", () => {
    requestId = document.getElementById("request").value.trim();
    reference = document.getElementById("reference").value.trim();
    session.resetFinalize();
    setFinalizeButton(false);
    setBusy("pay-sealed-btn", false);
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
  if (el) el.textContent = "No Request ID yet. Paste the merchant pay link at the top, or scan the merchant QR code below.";
  log("Waiting for a merchant request. Paste the merchant pay link at the top, or scan the merchant QR code below.");
}
