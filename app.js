// ThiqaPay frontend wiring, BNB Smart Chain testnet, chain 97
const BNB_TESTNET = { chainId: "0x61", chainName: "BNB Smart Chain Testnet", rpcUrls: ["https://data-seed-prebsc-1-s1.binance.org:8545"], nativeCurrency: { name: "tBNB", symbol: "tBNB", decimals: 18 }, blockExplorerUrls: ["https://testnet.bscscan.com"] };
let account = null;
let signedInAccount = null;

function signInNonce() {
  try {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, function (b) { return b.toString(16).padStart(2, "0"); }).join("");
  } catch (e) {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 14);
  }
}
function buildSignInMessage(address, nonce, timestamp) {
  return [
    "ThiqaPay sign in",
    "",
    "Address: " + address,
    "Network: BNB testnet (chain 97)",
    "Test tokens only, no real money.",
    "This signature does not move funds.",
    "Timestamp: " + timestamp,
    "Nonce: " + nonce
  ].join("\n");
}
function buildBillConfirmationMessage(bill, address, nonce, timestamp) {
  const amount = Number(bill && bill.amount);
  const amountText = Number.isFinite(amount)
    ? amount.toLocaleString("en-US", { maximumFractionDigits: 2 })
    : String((bill && bill.amount) || "");
  return [
    "ThiqaPay bill confirmation",
    "",
    "Bill: " + String((bill && bill.type) || ""),
    "Provider: " + String((bill && bill.to) || ""),
    "Amount: " + amountText + " " + String((bill && bill.currency) || "NGN"),
    "Number ending: " + String((bill && bill.refLast4) || ""),
    "Address: " + address,
    "Network: BNB testnet (chain 97)",
    "Demo only, no real money moved.",
    "This signature does not move funds.",
    "Timestamp: " + timestamp,
    "Nonce: " + nonce
  ].join("\n");
}
function utf8ToHex(text) {
  const bytes = new TextEncoder().encode(text);
  return "0x" + Array.from(bytes, function (b) { return b.toString(16).padStart(2, "0"); }).join("");
}
function setWalletStatus(text) {
  const el = typeof document !== "undefined" && document.getElementById("wallet");
  if (el) el.textContent = text;
}
function verifyWalletSignature(message, signature, address, label) {
  if (!/^0x[0-9a-fA-F]{130}$/.test(String(signature || ""))) {
    throw new Error("Wallet returned an invalid " + label + " signature.");
  }
  // Verify locally when ethers is present on the page. The main app does
  // not bundle ethers, so there the signature shape check above applies
  // and the seal page does full address recovery.
  if (typeof window !== "undefined" && window.ethers && window.ethers.verifyMessage) {
    const recovered = window.ethers.verifyMessage(message, signature);
    if (!recovered || recovered.toLowerCase() !== address.toLowerCase()) {
      throw new Error(label + " signature does not match the connected address.");
    }
  }
  return signature;
}
async function signInWithWallet(address) {
  const message = buildSignInMessage(address, signInNonce(), new Date().toISOString());
  setWalletStatus("Wallet connected. Sign the ThiqaPay sign in message in your wallet to continue.");
  const signature = await window.ethereum.request({
    method: "personal_sign",
    params: [utf8ToHex(message), address]
  });
  verifyWalletSignature(message, signature, address, "sign in");
  signedInAccount = address;
  if (typeof window !== "undefined") window.thiqapaySignedInAccount = address;
  return signature;
}
async function confirmBillWithWallet(bill, address) {
  const message = buildBillConfirmationMessage(bill, address, signInNonce(), new Date().toISOString());
  const signature = await window.ethereum.request({
    method: "personal_sign",
    params: [utf8ToHex(message), address]
  });
  return verifyWalletSignature(message, signature, address, "bill confirmation");
}

async function connectWallet() {
  if (!window.ethereum) { alert("Install MetaMask to use ThiqaPay testnet demo."); return null; }
  signedInAccount = null;
  if (typeof window !== "undefined") window.thiqapaySignedInAccount = null;
  try {
    setWalletStatus("Connecting wallet...");
    const accounts = await window.ethereum.request({ method: "eth_requestAccounts" });
    account = accounts[0];
    if (!account) throw new Error("No wallet account returned.");
    try { await window.ethereum.request({ method: "wallet_switchEthereumChain", params: [{ chainId: BNB_TESTNET.chainId }] }); }
    catch (e) {
      if (e && e.code === 4001) { setWalletStatus("Not signed in. BNB testnet switch was declined. Tap Connect wallet again and accept the switch and sign in message."); return null; }
      await window.ethereum.request({ method: "wallet_addEthereumChain", params: [BNB_TESTNET] });
    }
    await signInWithWallet(account);
    setWalletStatus("Connected: " + account.slice(0,6) + "..." + account.slice(-4) + " on BNB testnet. Signed in.");
    return account;
  } catch (e) {
    signedInAccount = null;
    if (typeof window !== "undefined") window.thiqapaySignedInAccount = null;
    if (e && e.code === 4001) {
      setWalletStatus("Not signed in. You declined the wallet sign in message. Tap Connect wallet again to sign in.");
    } else {
      setWalletStatus("Not signed in. " + ((e && e.message) || "Wallet connection failed.") + " Tap Connect wallet again.");
    }
    return null;
  }
}
function isSignedIn() {
  return !!(account && signedInAccount && signedInAccount.toLowerCase() === account.toLowerCase());
}
async function ensureSignedInForBill() {
  if (!window.ethereum) return null;
  if (isSignedIn()) {
    try {
      const accounts = await window.ethereum.request({ method: "eth_accounts" });
      const current = accounts && accounts[0];
      if (current && current.toLowerCase() === signedInAccount.toLowerCase()) {
        account = current;
        return account;
      }
    } catch (e) {
      // Fall through to a fresh connect and sign in below.
    }
    account = null;
    signedInAccount = null;
    window.thiqapaySignedInAccount = null;
  }
  return connectWallet();
}
if (typeof window !== "undefined" && window.ethereum && window.ethereum.on) {
  window.ethereum.on("accountsChanged", function (accounts) {
    const next = accounts && accounts[0];
    if (!next || !signedInAccount || next.toLowerCase() !== signedInAccount.toLowerCase()) {
      account = next || null;
      signedInAccount = null;
      window.thiqapaySignedInAccount = null;
      setWalletStatus(next ? "Wallet account changed. Tap Connect wallet to sign in with this account." : "Not connected");
    }
  });
}

function paymentLink(id) { return location.origin + location.pathname + "?pay=" + id; }

// Merchant request -> customer pay screen, linked by one payload.
// Demo mode until THIQA_CONFIG is set after testnet deploy: no real money moves.
const DEMO_RATES = { NGN: 1550, USD: 1, USDT: 1, BNB: 650 }; // per 1 USDT, demo only
function toUsdt(amount, currency) {
  if (currency === "NGN") return amount / DEMO_RATES.NGN;
  if (currency === "BNB") return amount * DEMO_RATES.BNB;
  return amount;
}
function esc(value) {
  return String(value == null ? "" : value).replace(/[&<>"']/g, function (c) {
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
  });
}
function money(amount, currency) {
  const n = Number(amount);
  return (Number.isFinite(n) ? n.toLocaleString(undefined, { maximumFractionDigits: 2 }) : "0") + " " + esc(currency || "");
}
function makeRequest() {
  const amount = parseFloat(document.getElementById("amt").value);
  const currency = document.getElementById("cur").value.split(" ")[0];
  const use = document.getElementById("use").value;
  const mode = document.getElementById("mode") ? document.getElementById("mode").value : "Exact only";
  if (!amount || amount <= 0) { alert("Enter an amount first."); return; }
  const req = { id: Date.now().toString(36), amount, currency, use, mode, merchant: account || "demo-merchant", ts: Date.now(), expiresAt: Date.now() + 15 * 60 * 1000 };
  const payload = btoa(unescape(encodeURIComponent(JSON.stringify(req))));
  const link = location.origin + location.pathname + "?pay=" + payload;
  document.getElementById("out").innerHTML =
    "Request ready: <b>" + money(amount, currency) + "</b> for " + esc(use) + "<br>Policy: <b>" + esc(mode) + "</b>. Customer sees policy before paying, amount stays sealed." +
    "<br>Customer pays about <b>" + toUsdt(amount, currency).toFixed(2) + " cUSDCMock</b> (demo rate, shown clear before confirm). Request expires in 15 minutes." +
    "<br><a href='" + link + "' style='color:#f2c14e'>Open customer pay screen</a>";
  const qrBox = document.getElementById("qr");
  qrBox.innerHTML = "";
  if (window.QRCode) { new QRCode(qrBox, { text: link, width: 220, height: 220 }); }
  else { qrBox.textContent = "QR library offline. Use the customer link above."; qrBox.style.fontSize = "16px"; }
  localStorage.setItem("thiqapay-last-request", JSON.stringify(req));
  saveHistory({ type: "Request created", amount, requestedAmount: amount, currency, use, mode, id: req.id, status: "Open, waiting customer" });
}
function loadCustomerScreen() {
  const payload = new URLSearchParams(location.search).get("pay");
  if (!payload) return;
  let req;
  try { req = JSON.parse(decodeURIComponent(escape(atob(payload)))); } catch (e) { return; }
  req.amount = Number(req.amount);
  if (!req.id || !Number.isFinite(req.amount) || req.amount <= 0) return;
  const box = document.getElementById("customer");
  box.style.display = "block";
  document.getElementById("cust-detail").innerHTML =
    "Pay <b>" + money(req.amount, req.currency) + "</b> for " + esc(req.use) + "<br>Merchant policy: <b>" + esc(req.mode || "Exact only") + "</b>" +
    "<br>That is about <b>" + toUsdt(req.amount, req.currency).toFixed(2) + " cUSDCMock</b> at the demo rate." +
    "<br><span class='small'>Amount stays encrypted on chain. Merchant sees proof of payment, not your balance. Request " + esc(req.id) + ".</span>";
  const payInput = document.getElementById("cust-amt");
  if (payInput) payInput.value = req.amount;
  const prior = historyList().find(function (e) { return e.id === req.id && e.settledAt; });
  if (prior) {
    document.getElementById("cust-out").textContent = "This request is already recorded on this device: " + prior.status + ". Create a new request to test again.";
    const payBtn = document.getElementById("pay-btn");
    if (payBtn) payBtn.disabled = true;
  } else if (req.expiresAt && Date.now() > req.expiresAt) {
    document.getElementById("cust-out").textContent = "This payment request has expired. Ask the merchant for a new QR.";
    const payBtn = document.getElementById("pay-btn");
    if (payBtn) payBtn.disabled = true;
  }
  box.scrollIntoView({ behavior: "smooth" });
  window.__thiqapayRequest = req;
}
function settlementOutcome(requestedAmount, paidAmount, mode) {
  const acceptPartial = String(mode || "").toLowerCase().indexOf("accept partial") === 0;
  if (Math.abs(paidAmount - requestedAmount) < 0.005) return "paid-in-full";
  if (paidAmount < requestedAmount && acceptPartial && paidAmount > 0) return "partial-accepted";
  if (paidAmount < requestedAmount) return "underpay-refund";
  return "overpay-refund";
}
async function payRequest() {
  const req = window.__thiqapayRequest;
  if (!req) return;
  const prior = historyList().find(function (e) { return e.id === req.id && e.settledAt; });
  if (prior) {
    document.getElementById("cust-out").textContent = "Already recorded on this device: " + prior.status + ". Create a new request to test again.";
    return;
  }
  const payInput = document.getElementById("cust-amt");
  const paidAmount = payInput ? Number(payInput.value) : Number(req.amount);
  if (!Number.isFinite(paidAmount) || paidAmount <= 0) { alert("Enter the amount you are paying first."); return; }
  if (req.expiresAt && Date.now() > req.expiresAt) {
    document.getElementById("cust-out").textContent = "This payment request has expired. Ask the merchant for a new QR.";
    return;
  }
  if (!THIQA_CONFIG.thiqaPayAddress) {
    const requestedAmount = Number(req.amount);
    const outcome = settlementOutcome(requestedAmount, paidAmount, req.mode);
    const status = {
      "paid-in-full": "Demo paid in full, settled to merchant, no real money",
      "partial-accepted": "Demo partial accepted by merchant policy, settled to merchant, no real money",
      "underpay-refund": "Demo underpayment refunded to payer by exact-only policy, no real money",
      "overpay-refund": "Demo overpayment refunded to payer, no real money"
    }[outcome];
    saveHistory({
      type: "Payment", amount: paidAmount, requestedAmount, paidAmount,
      remainingAmount: Math.max(requestedAmount - paidAmount, 0),
      currency: req.currency, use: req.use, mode: req.mode, id: req.id,
      status, settledAt: Date.now()
    });
    document.getElementById("cust-out").innerHTML =
      "Demo receipt: request <b>" + esc(req.id) + "</b>, requested <b>" + money(requestedAmount, req.currency) +
      "</b>, paid <b>" + money(paidAmount, req.currency) + "</b>.<br>" + esc(status) + ". " +
      "Live payment switches on after the testnet contract is deployed and its address is set here.";
    const payBtn = document.getElementById("pay-btn");
    if (payBtn) payBtn.disabled = true;
    return;
  }
  document.getElementById("cust-out").textContent = "Contract set. Live confidentialTransferAndCall wiring is the next step.";
}
if (typeof document !== "undefined") document.addEventListener("DOMContentLoaded", loadCustomerScreen);

// Live wiring, switched on only after deploy sets both addresses below.
// Merchant: encrypt amount with Zama relayer SDK, call createRequest.
// Customer: encrypt amount, call token confidentialTransferAndCall to ThiqaPay
// with data abi.encode(requestId). Then public decrypt paidInFull and
// finalizePayment with proof. SDK import and cUSDCMock address come from Zama
// workshop 22 Dec, do not guess them here.
const THIQA_CONFIG = { thiqaPayAddress: "0xde701da6fb8cfbca1bd9ac42f49c72050f8a6f32", confidentialTokenAddress: "0xbD875FBC6048461f703691793049Da082CeF9e78", underlyingTokenAddress: "0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC", relayerUrl: "https://relayer.testnet.zama.org" };
async function liveStatus() {
  if (!THIQA_CONFIG.thiqaPayAddress) return "Live testnet contract deployed, no real money moves.";
  return "Live testnet contract set: " + THIQA_CONFIG.thiqaPayAddress;
}


// Transaction history, device private plus on-chain events after deploy.
// Stored fields never include seed, private key, or decrypted takings.
function historyList() {
  try {
    const list = JSON.parse(localStorage.getItem("thiqapay-history") || "[]");
    return Array.isArray(list) ? list : [];
  } catch (e) { return []; }
}
function saveHistory(entry) {
  const list = historyList();
  const index = list.findIndex(function (e) { return e.id === entry.id; });
  if (index >= 0) {
    // One record per request: payment updates the request instead of
    // leaving a stale open entry plus a separate payment entry.
    list[index] = { ...list[index], ...entry, ts: list[index].ts || Date.now(), updatedAt: Date.now() };
  } else {
    list.unshift({ ...entry, ts: Date.now() });
  }
  localStorage.setItem("thiqapay-history", JSON.stringify(list.slice(0, 100)));
  renderHistory();
}
function renderHistory() {
  const box = document.getElementById("history");
  if (!box) return;
  const list = historyList();
  if (!list.length) { box.textContent = "No transactions yet."; return; }
  box.innerHTML = list.map(function (e) {
    const requested = e.requestedAmount != null ? e.requestedAmount : e.amount;
    let amounts = "requested " + money(requested, e.currency);
    if (e.paidAmount != null) amounts += ", paid " + money(e.paidAmount, e.currency);
    if (Number(e.remainingAmount) > 0) amounts += ", remaining " + money(e.remainingAmount, e.currency);
    return "<p><b>" + esc(e.type) + "</b> " + amounts + " for " + esc(e.use) +
      "<br><span class='small'>" + esc(new Date(e.updatedAt || e.ts).toLocaleString()) + " - " + esc(e.status) +
      " - policy " + esc(e.mode || "Exact only") + " - request " + esc(e.id) + "</span></p>";
  }).join("");
}
function clearHistory() {
  if (!confirm("Clear ThiqaPay history on this device?")) return;
  localStorage.removeItem("thiqapay-history");
  renderHistory();
}
if (typeof document !== "undefined") document.addEventListener("DOMContentLoaded", renderHistory);


// Merchant bill payment, demo until licensed bill partner API is connected.
// Never store full meter or account number in history, only last 4 digits.
// Tapping Pay bill always opens the wallet: sign in first if needed, then
// a bill confirmation signature for this bill. No signature, no receipt.
let payBillInFlight = false;
async function payBill() {
  if (payBillInFlight) return;
  const out = document.getElementById("billout");
  const btn = document.getElementById("pay-bill-btn");
  const type = document.getElementById("billtype").value;
  let to = document.getElementById("billto").value.trim(); if(to==="Other") to=document.getElementById("billto-other").value.trim();
  const ref = document.getElementById("billref").value.trim();
  const amount = parseFloat(document.getElementById("billamt").value);
  const currency = document.getElementById("billcur").value;
  if (!to || !ref || !amount || amount <= 0) {
    out.textContent = "Bill not paid. Enter provider, number and amount first.";
    alert("Enter provider, number and amount first.");
    return;
  }
  if (currency !== "NGN") {
    out.textContent = "Bill not paid. Bill partner settles in naira. Choose NGN for this demo.";
    alert("Bill partner settles in naira. Choose NGN for this demo, crypto conversion comes before live bills.");
    return;
  }
  if (typeof window === "undefined" || !window.ethereum) {
    out.textContent = "Bill not paid. No wallet found. Open this page in your wallet app browser, or install MetaMask on PC, then tap Pay bill again. No demo receipt was created.";
    return;
  }
  payBillInFlight = true;
  if (btn) btn.disabled = true;
  try {
    out.textContent = isSignedIn()
      ? "Opening your wallet. Sign the ThiqaPay bill confirmation to continue. No receipt until you sign."
      : "Opening your wallet. Connect, accept BNB testnet, and sign the ThiqaPay sign in message. Then sign the bill confirmation. No receipt until you sign.";
    const signer = await ensureSignedInForBill();
    if (!signer) {
      out.textContent = "Bill not paid. Wallet sign in did not finish. Tap Pay bill again and sign the ThiqaPay sign in message in your wallet. No demo receipt was created.";
      return;
    }
    out.textContent = "Opening your wallet. Sign the ThiqaPay bill confirmation for this bill. Demo only, this signature does not move funds.";
    await confirmBillWithWallet(
      { type: type, to: to, amount: amount, currency: currency, refLast4: ref.slice(-4) },
      signer
    );
    const id = "bill-" + Date.now().toString(36);
    out.innerHTML =
      "Demo bill receipt: <b>" + amount.toLocaleString() + " " + esc(currency) + "</b> for " + esc(type) +
      " to " + esc(to) + ", number ending " + esc(ref.slice(-4)) +
      ". Wallet confirmed. No real money moved. Live bill payment needs licensed partner and merchant takings balance check.";
    saveHistory({ type: "Bill payment", amount, currency, use: type + " to " + to + " ending " + ref.slice(-4), mode: "Merchant bills", id, status: "Demo paid, wallet confirmed, no real money" });
  } catch (e) {
    if (e && e.code === 4001) {
      out.textContent = "Bill not paid. You declined the wallet confirmation. Tap Pay bill again and sign in your wallet to continue. No demo receipt was created.";
    } else {
      out.textContent = "Bill not paid. " + ((e && e.message) || "Wallet confirmation failed.") + " Tap Pay bill again. No demo receipt was created.";
    }
  } finally {
    payBillInFlight = false;
    if (btn) btn.disabled = false;
  }
}


// Thiqa assistant. Laser Blue runs on the ThiqaPay server only, with the
// Fortytwo key in server environment, never in this frontend. The Render
// server below is the default on every device, a saved custom URL overrides
// it, and clearing the custom URL returns to this default. Laser Blue is
// tried first with a long wait for Render wake up and one server retry.
// The separate on-device demo parser is named only after a real failure to
// reach Laser Blue or use its reply. Assistant only prepares the bill,
// merchant confirms in pay bills form before any payment.
const DEFAULT_ASSISTANT_SERVER_URL = "https://thiqapay-assistant.onrender.com";
const ASSISTANT_FETCH_TIMEOUT_MS = 150000;
const ASSISTANT_WAKING_MESSAGE_MS = 4000;
const ASSISTANT_STILL_PREPARING_MESSAGE_MS = 45000;
function parseAssistantLocal(text) {
  const numbers = text.match(/\d{6,}/g) || [];
  const refNumber = numbers.length ? numbers[numbers.length - 1] : "";
  // Remove meter or phone number first, so it is never read as the amount.
  const withoutRef = refNumber ? text.replace(refNumber, " ") : text;
  const amountMatch = withoutRef.replace(/,/g, "").match(/(\d+(?:\.\d+)?)\s*(k)?/i);
  const parsedAmount = amountMatch ? Number(amountMatch[1]) * (amountMatch[2] ? 1000 : 1) : null;
  const lower = text.toLowerCase();
  let type = "Electricity";
  if (lower.includes("airtime")) type = "Airtime";
  else if (lower.includes("data")) type = "Data";
  else if (lower.includes("dstv") || lower.includes("gotv") || lower.includes("cable")) type = "Cable TV";
  else if (lower.includes("school") || lower.includes("university") || lower.includes("polytechnic") || lower.includes("college")) type = "School fees";
  else if (lower.includes("rent")) type = "Shop rent";
  else if (lower.includes("transport")) type = "Transport";
  else if (lower.includes("supplier")) type = "Supplier payment";
  const providers = ["IKEDC","EKEDP","AEDC","IBEDC","PHED","EEDC","KEDCO","JED","BEDC","YEDC","KAEDCO","MTN","Airtel","Glo","9mobile","DSTV","GOtv","Startimes","Showmax"];
  let provider = providers.find(function (p) { return lower.includes(p.toLowerCase()); }) || "";
  if (!provider && lower.includes("ekedc")) provider = "EKEDP";
  let schoolKind = "";
  if (type === "School fees") {
    schoolKind = "University";
    if (lower.includes("polytechnic") || lower.includes("poly")) schoolKind = "Polytechnic";
    else if (lower.includes("college")) schoolKind = "College";
    else if (lower.includes("secondary")) schoolKind = "Secondary school";
    else if (lower.includes("primary")) schoolKind = "Primary school";
    provider = "";
  }
  return { billType: type, type: type, provider: provider, amountNGN: parsedAmount, amount: parsedAmount, number: refNumber, ref: refNumber, schoolKind: schoolKind, schoolName: "", needsConfirm: true };
}
function assistantServerUrl() {
  try {
    const saved = (localStorage.getItem("thiqapay-assistant-server") || "").trim().replace(/\/$/, "");
    if (saved) return saved;
  } catch (e) {}
  const configured = (typeof window !== "undefined" && window.THIQAPAY_ASSISTANT_URL || "").trim().replace(/\/$/, "");
  return configured || DEFAULT_ASSISTANT_SERVER_URL;
}
function applyAssistantBill(bill, sourceLabel) {
  const out = document.getElementById("aiout");
  const type = bill.billType || bill.type || "Electricity";
  const amount = bill.amountNGN != null ? bill.amountNGN : bill.amount;
  const refNumber = bill.number || bill.ref || "";
  document.getElementById("billtype").value = type;
  if (type === "School fees" && bill.schoolKind) {
    const kindEl = document.getElementById("school-kind");
    if (kindEl) kindEl.value = bill.schoolKind;
  }
  if (typeof updateProviders === "function") updateProviders();
  const sel = document.getElementById("billto");
  const other = document.getElementById("billto-other");
  const wanted = (type === "School fees" ? (bill.schoolName || bill.provider || "") : (bill.provider || "")).trim();
  if (wanted && sel) {
    const options = [...sel.options];
    let match = options.find(o => o.value.toLowerCase() === wanted.toLowerCase());
    if (!match) match = options.find(o => o.value !== "Other" && o.value.toLowerCase().includes(wanted.toLowerCase()));
    if (!match && type === "School fees") {
      const aliases = {"abu":"Ahmadu Bello","unilag":"University of Lagos","oau":"Obafemi Awolowo","unn":"University of Nigeria","uniben":"University of Benin","unilorin":"University of Ilorin","buk":"Bayero","lasu":"Lagos State University","yabatech":"Yaba College","kadpoly":"Kaduna Polytechnic","mapoly":"Moshood Abiola"};
      const key = Object.keys(aliases).find(k => wanted.toLowerCase().includes(k));
      if (key) match = options.find(o => o.value.includes(aliases[key]));
    }
    if (match) { sel.value = match.value; if (other) other.style.display = "none"; }
    else { sel.value = "Other"; if (other) { other.value = wanted; other.style.display = "block"; } }
  }
  if (amount) document.getElementById("billamt").value = amount;
  const curEl = document.getElementById("billcur");
  if (curEl) curEl.value = "NGN";
  if (refNumber) document.getElementById("billref").value = refNumber;
  out.innerHTML = sourceLabel + " Prepared <b>" + esc(type) + "</b>" + (wanted ? " to <b>" + esc(wanted) + "</b>" : "") +
    (amount ? ", amount <b>" + Number(amount).toLocaleString() + " NGN</b>" : "") +
    ". Check number carefully, then tap Pay bill. I will not pay without your confirm.";
}
function assistantDemoLabel(reason) {
  if (reason === "no-server-key") {
    return "Laser Blue server is not connected with a key, so the on-device demo parser prepared this.";
  }
  if (reason === "laser-unreachable") {
    return "Laser Blue could not be reached after retrying, so the on-device demo parser prepared this.";
  }
  if (reason) {
    return "Laser Blue reply could not be used, so the on-device demo parser prepared this.";
  }
  return "Laser Blue server could not be reached, so the on-device demo parser prepared this.";
}
async function askAssistant() {
  const text = document.getElementById("aiask").value.trim();
  const out = document.getElementById("aiout");
  const button = document.getElementById("assistant-prepare-btn");
  if (!text) { out.textContent = "Tell me bill type, amount and number."; return; }
  const server = assistantServerUrl();
  if (!server) {
    applyAssistantBill(parseAssistantLocal(text), assistantDemoLabel(""));
    return;
  }
  if (button) button.disabled = true;
  out.textContent = "Preparing with Laser Blue. Please wait.";
  const wakingTimer = setTimeout(function () {
    out.textContent = "Waking Laser Blue server. Free server can take a little while, please wait.";
  }, ASSISTANT_WAKING_MESSAGE_MS);
  const preparingTimer = setTimeout(function () {
    out.textContent = "Laser Blue is still preparing. The server retries once if needed, please wait.";
  }, ASSISTANT_STILL_PREPARING_MESSAGE_MS);
  try {
    const controller = new AbortController();
    const timer = setTimeout(function () { controller.abort(); }, ASSISTANT_FETCH_TIMEOUT_MS);
    let res;
    let data;
    try {
      res = await fetch(server + "/api/assistant/parse", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({ text: text })
      });
      if (!res.ok) throw new Error("server " + res.status);
      data = await res.json();
    } finally { clearTimeout(timer); }
    if (!data || !data.bill) throw new Error("bad server reply");
    const label = data.source === "laser-blue-server"
      ? "Laser Blue server prepared this."
      : assistantDemoLabel(data.reason || "");
    applyAssistantBill(data.bill, label);
  } catch (e) {
    applyAssistantBill(parseAssistantLocal(text), assistantDemoLabel(""));
  } finally {
    clearTimeout(wakingTimer);
    clearTimeout(preparingTimer);
    if (button) button.disabled = false;
  }
}

if (typeof module !== "undefined") module.exports = { settlementOutcome, toUsdt, parseAssistantLocal, buildSignInMessage, buildBillConfirmationMessage, utf8ToHex, payBill, connectWallet, isSignedIn, DEFAULT_ASSISTANT_SERVER_URL, ASSISTANT_FETCH_TIMEOUT_MS, ASSISTANT_WAKING_MESSAGE_MS, ASSISTANT_STILL_PREPARING_MESSAGE_MS, assistantServerUrl, assistantDemoLabel };
