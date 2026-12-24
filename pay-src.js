// ThiqaPay customer pay screen bundle, pay.html.
// Customer only: connect and sign in, mint and wrap the exact
// amount, pay sealed, check status and finalize proof. Merchant
// create and decrypt live in the main app, never on this screen.
// The link and QR that brought the customer here carry no amount.
import { ethers } from "ethers";
import {
  THIQA, CTOKEN, UTOKEN, thiqaAbi, tokenAbi, erc20Abi,
  escHtml, microFromValue, formatMicro, createWalletSession, REQUEST_STATUSES
} from "./thiqa-seal-core.mjs";
import { parsePayLink } from "./pay-link.mjs";

const out = document.getElementById("out");
function log(msg) { out.innerHTML += "<p>" + msg + "</p>"; }

const session = createWalletSession({ log });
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
    throw new Error("No Request ID yet. Scan the merchant QR code, or paste the merchant pay link above first.");
  }
  return value;
}

async function guardNotMerchant(rid) {
  const req = await session.readRequest(rid);
  if (req[0].toLowerCase() === state.account.toLowerCase()) {
    throw new Error("This is the merchant wallet for this request. Switch your wallet to the customer account, tap Connect wallet and sign in again. Merchant cannot pay self.");
  }
  return req;
}

// Fill Request ID and reference from a pasted link or a scanned
// merchant QR code. The amount is never taken from the link or QR:
// parsePayLink drops it, and the address bar is rewritten clean.
function applyPayLink(text, sourceLabel) {
  const parsed = parsePayLink(text);
  requestId = parsed.requestId;
  reference = parsed.reference;
  document.getElementById("request").value = requestId;
  document.getElementById("reference").value = reference;
  const clean = "pay.html?request=" + encodeURIComponent(requestId) +
    (reference ? "&reference=" + encodeURIComponent(reference) : "");
  try { history.replaceState(null, "", clean); } catch (e) { /* file preview */ }
  const heading = document.getElementById("pay-heading-detail");
  if (heading) {
    heading.textContent = "Paying merchant request " + requestId +
      (reference ? ", reference " + reference : "") +
      ". Amount is sealed, the merchant tells you the cUSDCMock amount to type below.";
  }
  setFinalizeButton(false);
  session.resetFinalize();
  log("<b>" + sourceLabel + " loaded: Request " + escHtml(requestId) +
    (reference ? ", reference " + escHtml(reference) : "") + ".</b>" +
    (parsed.hadAmount ? " The link carried an amount, it was ignored. Type the amount the merchant told you." : "") +
    " Now connect your customer wallet and type the amount.");
  window.checkPayStatus();
  return parsed;
}

window.usePastedLink = () => {
  const input = document.getElementById("paste-link");
  try {
    applyPayLink(input.value, "Pasted link");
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
  if (!quiet) setScanStatus("Camera stopped. You can scan again, or paste the pay link below.");
};

window.scanMerchantQr = async () => {
  if (scanning) return;
  if (!("BarcodeDetector" in window)) {
    setScanStatus("This browser cannot scan QR codes here. Paste the merchant pay link below instead, it works the same.");
    log("QR scanning is not available in this browser. Paste the merchant pay link in the box above and tap Use this link.");
    const input = document.getElementById("paste-link");
    if (input) input.focus();
    return;
  }
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    setScanStatus("No camera access in this browser. Paste the merchant pay link below instead.");
    return;
  }
  let detector;
  try {
    detector = new window.BarcodeDetector({ formats: ["qr_code"] });
  } catch (e) {
    setScanStatus("This browser cannot scan QR codes here. Paste the merchant pay link below instead, it works the same.");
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
      ? "Camera permission was denied. Allow camera access to scan, or paste the merchant pay link below instead."
      : "Camera could not start. Paste the merchant pay link below instead.");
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
          applyPayLink(raw, "Merchant QR");
          window.stopQrScan(true);
          setScanStatus("Merchant QR scanned. Request loaded below, now connect your customer wallet.");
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
  try { await session.connect(); }
  catch (e) { session.updateConnectVisibility(); log("Error: " + (e.shortMessage || e.message)); }
};
window.paySwitchWallet = () => session.switchWallet();
window.payDisconnectWallet = () => session.disconnectWallet();

window.getTestTokens = async () => {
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
  } catch (e) { log("Error: " + (e.shortMessage || e.message)); }
};

window.paySealed = async () => {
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
    log("<b>Payment escrowed, amount sealed.</b> Now finalize with public proof, or the merchant can finalize in the main app.");
    await window.checkPayStatus();
  } catch (e) { log("Error: " + (e.shortMessage || e.message)); }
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
    text += " Merchant policy: " + mode + ". Currency: " + req[1] + ".";
    if (req[2]) text += " Reference: " + req[2] + ".";
  }
  el.textContent = text;
}

// Status check reads the chain directly, no wallet needed. It shows
// policy, currency and Paid or Refunded proof, never the amount.
window.checkPayStatus = async () => {
  const el = document.getElementById("pay-status");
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
  }
};

const pasteInput = document.getElementById("paste-link");
if (pasteInput) {
  pasteInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") { event.preventDefault(); window.usePastedLink(); }
  });
}
session.updateConnectVisibility();
// The amount is never read from the link. The merchant tells the
// customer the amount, the customer types it here, it stays sealed.
// A link opened directly, pasted, or scanned all go through
// parsePayLink, which drops any amount parameter.
try {
  applyPayLink(location.href, "Merchant link");
} catch (e) {
  const el = document.getElementById("pay-status");
  if (el) el.textContent = "No Request ID yet. Scan the merchant QR code above, or paste the merchant pay link.";
  log("Waiting for a merchant request. Scan the merchant QR code, or paste the pay link above.");
}
