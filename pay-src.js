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
    throw new Error("This pay link is missing its Request ID. Ask the merchant for a fresh customer pay link or QR.");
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

const qs = new URLSearchParams(location.search);
requestId = (qs.get("request") || "").trim();
reference = (qs.get("reference") || "").trim();
// The amount is never read from the link. The merchant tells the
// customer the amount, the customer types it here, it stays sealed.
if (requestId) document.getElementById("request").value = requestId;
if (reference) document.getElementById("reference").value = reference;
const heading = document.getElementById("pay-heading-detail");
if (heading && (requestId || reference)) {
  heading.textContent = "Paying merchant request " + (requestId || "") +
    (reference ? ", reference " + reference : "") +
    ". Amount is sealed, the merchant tells you the cUSDCMock amount to type below.";
}
session.updateConnectVisibility();
if (/^\d+$/.test(requestId)) {
  window.checkPayStatus();
} else {
  const el = document.getElementById("pay-status");
  if (el) el.textContent = "No Request ID in this link yet. Ask the merchant for the customer pay link or QR from the main app.";
  log("Waiting for a merchant request link. " + escHtml(reference ? "Reference " + reference + "." : ""));
}
