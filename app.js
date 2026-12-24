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
  const intl = !!(bill && bill.country);
  return [
    "ThiqaPay bill confirmation",
    "",
    "Bill: " + String((bill && bill.type) || ""),
    (intl ? "Country: " + String(bill.country) : null),
    (intl ? "Category: " + String((bill && bill.type) || "") : null),
    (intl ? "Biller: " : "Provider: ") + String((bill && bill.to) || ""),
    "Amount: " + amountText + " " + String((bill && bill.currency) || "NGN"),
    (intl ? "Pay with: " + String((bill && bill.asset) || "") : null),
    (intl ? "Reference ending: " : "Number ending: ") + String((bill && bill.refLast4) || ""),
    "Address: " + address,
    "Network: BNB testnet (chain 97)",
    "Demo only, no real money moved.",
    "This signature does not move funds.",
    "Timestamp: " + timestamp,
    "Nonce: " + nonce
  ].filter(function (line) { return line !== null; }).join("\n");
}
function utf8ToHex(text) {
  const bytes = new TextEncoder().encode(text);
  return "0x" + Array.from(bytes, function (b) { return b.toString(16).padStart(2, "0"); }).join("");
}
function setWalletStatus(text) {
  const el = typeof document !== "undefined" && document.getElementById("wallet");
  if (el) el.textContent = text;
  updateConnectWalletVisibility();
}
// Once connected and signed in, the Connect wallet button goes away
// everywhere. It only comes back when signed out, disconnected, the
// account changes, the chain is wrong, or sign in is declined. Merely
// detecting an account on page load never hides it.
function updateConnectWalletVisibility() {
  if (typeof document === "undefined" || !document.querySelectorAll) return isSignedIn();
  const signedIn = isSignedIn();
  document.querySelectorAll(".connect-wallet-btn").forEach(function (btn) {
    btn.style.display = signedIn ? "none" : "";
    btn.setAttribute("aria-hidden", signedIn ? "true" : "false");
  });
  const actions = document.getElementById("wallet-actions");
  if (actions) actions.style.display = signedIn ? "flex" : "none";
  return signedIn;
}
function disconnectWallet() {
  account = null;
  signedInAccount = null;
  if (typeof window !== "undefined") window.thiqapaySignedInAccount = null;
  setWalletStatus("Not connected");
  updateConnectWalletVisibility();
}
async function switchWallet() {
  disconnectWallet();
  if (typeof window === "undefined" || !window.ethereum) return null;
  try {
    // Ask the wallet to show its account picker where supported.
    await window.ethereum.request({ method: "wallet_requestPermissions", params: [{ eth_accounts: {} }] });
  } catch (e) {
    if (e && e.code === 4001) {
      setWalletStatus("Not signed in. Wallet switch was declined. Tap Connect wallet to sign in.");
      return null;
    }
    // Older wallets may not support the picker, connect normally below.
  }
  return connectWallet();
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
  updateConnectWalletVisibility();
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
    updateConnectWalletVisibility();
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
      updateConnectWalletVisibility();
    }
  });
  window.ethereum.on("chainChanged", function (chainId) {
    if (String(chainId).toLowerCase() !== BNB_TESTNET.chainId) {
      signedInAccount = null;
      window.thiqapaySignedInAccount = null;
      setWalletStatus("Wrong network. Tap Connect wallet to switch to BNB testnet and sign in.");
    } else if (!isSignedIn()) {
      setWalletStatus(account ? "Wallet found on BNB testnet. Tap Connect wallet to sign in." : "Not connected");
    }
    updateConnectWalletVisibility();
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



// International bills demo. Country and biller lists are a demo
// catalogue only, not live biller coverage. Demo only, no real money
// moved. In the live version a licensed partner converts crypto to
// local currency and pays the biller locally. The biller does not
// receive crypto. Settlement time is partner dependent, not
// guaranteed. Rates below are demo only, local currency per 1 USD.
const INTL_BILL_COUNTRIES = [
  { name: "Ghana", currency: "GHS", ratePerUsd: 12 },
  { name: "Kenya", currency: "KES", ratePerUsd: 129 },
  { name: "South Africa", currency: "ZAR", ratePerUsd: 17 },
  { name: "Egypt", currency: "EGP", ratePerUsd: 48 },
  { name: "Morocco", currency: "MAD", ratePerUsd: 9.2 },
  { name: "Senegal", currency: "XOF", ratePerUsd: 580 },
  { name: "Cameroon", currency: "XAF", ratePerUsd: 580 },
  { name: "Uganda", currency: "UGX", ratePerUsd: 3600 },
  { name: "Tanzania", currency: "TZS", ratePerUsd: 2500 },
  { name: "Rwanda", currency: "RWF", ratePerUsd: 1450 },
  { name: "Zambia", currency: "ZMW", ratePerUsd: 23 },
  { name: "Ethiopia", currency: "ETB", ratePerUsd: 150 },
  { name: "Angola", currency: "AOA", ratePerUsd: 920 },
  { name: "Mozambique", currency: "MZN", ratePerUsd: 64 },
  { name: "Botswana", currency: "BWP", ratePerUsd: 13.5 },
  { name: "Algeria", currency: "DZD", ratePerUsd: 135 },
  { name: "Tunisia", currency: "TND", ratePerUsd: 3.1 },
  { name: "Nigeria", currency: "NGN", ratePerUsd: 1550 },
  { name: "India", currency: "INR", ratePerUsd: 88 },
  { name: "Pakistan", currency: "PKR", ratePerUsd: 280 },
  { name: "Philippines", currency: "PHP", ratePerUsd: 58 },
  { name: "Malaysia", currency: "MYR", ratePerUsd: 4.2 },
  { name: "Indonesia", currency: "IDR", ratePerUsd: 16500 },
  { name: "Bangladesh", currency: "BDT", ratePerUsd: 122 },
  { name: "Nepal", currency: "NPR", ratePerUsd: 140 },
  { name: "Sri Lanka", currency: "LKR", ratePerUsd: 300 },
  { name: "Vietnam", currency: "VND", ratePerUsd: 26000 },
  { name: "Thailand", currency: "THB", ratePerUsd: 32 },
  { name: "Cambodia", currency: "KHR", ratePerUsd: 4000 },
  { name: "Japan", currency: "JPY", ratePerUsd: 155 },
  { name: "South Korea", currency: "KRW", ratePerUsd: 1400 },
  { name: "China", currency: "CNY", ratePerUsd: 7.2 },
  { name: "Singapore", currency: "SGD", ratePerUsd: 1.3 },
  { name: "Kazakhstan", currency: "KZT", ratePerUsd: 500 },
  { name: "Uzbekistan", currency: "UZS", ratePerUsd: 12000 },
  { name: "United Arab Emirates", currency: "AED", ratePerUsd: 3.67 },
  { name: "Saudi Arabia", currency: "SAR", ratePerUsd: 3.75 },
  { name: "Qatar", currency: "QAR", ratePerUsd: 3.64 },
  { name: "Kuwait", currency: "KWD", ratePerUsd: 0.31 },
  { name: "Turkey", currency: "TRY", ratePerUsd: 42 },
  { name: "Jordan", currency: "JOD", ratePerUsd: 0.71 },
  { name: "Israel", currency: "ILS", ratePerUsd: 3.3 },
  { name: "Iraq", currency: "IQD", ratePerUsd: 1310 },
  { name: "United States", currency: "USD", ratePerUsd: 1 },
  { name: "United Kingdom", currency: "GBP", ratePerUsd: 0.79 },
  { name: "Spain", currency: "EUR", ratePerUsd: 0.92 },
  { name: "Italy", currency: "EUR", ratePerUsd: 0.92 },
  { name: "Germany", currency: "EUR", ratePerUsd: 0.92 },
  { name: "France", currency: "EUR", ratePerUsd: 0.92 },
  { name: "Poland", currency: "PLN", ratePerUsd: 3.9 },
  { name: "Romania", currency: "RON", ratePerUsd: 4.7 },
  { name: "Ukraine", currency: "UAH", ratePerUsd: 42 },
  { name: "Canada", currency: "CAD", ratePerUsd: 1.4 },
  { name: "Australia", currency: "AUD", ratePerUsd: 1.55 },
  { name: "Mexico", currency: "MXN", ratePerUsd: 18 },
  { name: "Brazil", currency: "BRL", ratePerUsd: 5.4 },
  { name: "Colombia", currency: "COP", ratePerUsd: 3900 },
  { name: "Peru", currency: "PEN", ratePerUsd: 3.7 },
  { name: "Argentina", currency: "ARS", ratePerUsd: 1400 },
  { name: "Chile", currency: "CLP", ratePerUsd: 950 },
  { name: "Guatemala", currency: "GTQ", ratePerUsd: 7.8 },
  { name: "Costa Rica", currency: "CRC", ratePerUsd: 500 },
  { name: "Dominican Republic", currency: "DOP", ratePerUsd: 60 },
  { name: "Paraguay", currency: "PYG", ratePerUsd: 7300 },
  { name: "Uruguay", currency: "UYU", ratePerUsd: 40 }
];
const INTL_BILL_CATEGORIES = [
  "Electricity", "Water", "Internet", "Mobile", "Cable TV",
  "Education", "Insurance", "Government fees", "Credit card", "Other"
];
// Demo catalogue examples only. These are generic example names, not
// a claim that any named biller is live or covered.
const INTL_BILLERS = {
  "Electricity": ["National electricity utility (demo example)", "City power distributor (demo example)", "Prepaid electricity provider (demo example)", "Other biller"],
  "Water": ["City water utility (demo example)", "National water company (demo example)", "Other biller"],
  "Internet": ["Home internet provider (demo example)", "Fibre broadband provider (demo example)", "Other biller"],
  "Mobile": ["Mobile network operator (demo example)", "Mobile postpaid provider (demo example)", "Other biller"],
  "Cable TV": ["Cable TV provider (demo example)", "Satellite TV provider (demo example)", "Other biller"],
  "Education": ["University or college (demo example)", "School fees office (demo example)", "Other biller"],
  "Insurance": ["Insurance company (demo example)", "Health insurer (demo example)", "Other biller"],
  "Government fees": ["Government agency (demo example)", "City council fees (demo example)", "Other biller"],
  "Credit card": ["Card issuer bank (demo example)", "Credit card provider (demo example)", "Other biller"],
  "Other": ["Other biller"]
};
const INTL_BILL_ASSETS = [
  { symbol: "USDT", demoUsdPrice: 1 },
  { symbol: "USDC", demoUsdPrice: 1 },
  { symbol: "BNB", demoUsdPrice: 650 },
  { symbol: "BTC", demoUsdPrice: 97000 },
  { symbol: "ETH", demoUsdPrice: 3400 }
];
const INTL_BILL_DEMO_FEE_RATE = 0.015;

function intlCountryByName(name) {
  return INTL_BILL_COUNTRIES.find(function (c) { return c.name === name; }) || null;
}
function intlAssetBySymbol(symbol) {
  return INTL_BILL_ASSETS.find(function (a) { return a.symbol === symbol; }) || null;
}
function estimateIntlBill(amount, countryName, assetSymbol) {
  const country = intlCountryByName(countryName);
  const asset = intlAssetBySymbol(assetSymbol);
  const local = Number(amount);
  if (!country || !asset || !Number.isFinite(local) || local <= 0) return null;
  const usd = local / country.ratePerUsd;
  const feeUsd = usd * INTL_BILL_DEMO_FEE_RATE;
  const totalUsd = usd + feeUsd;
  return {
    country: country.name,
    currency: country.currency,
    ratePerUsd: country.ratePerUsd,
    amount: local,
    usd: usd,
    feeRate: INTL_BILL_DEMO_FEE_RATE,
    feeUsd: feeUsd,
    totalUsd: totalUsd,
    asset: asset.symbol,
    assetDemoUsdPrice: asset.demoUsdPrice,
    crypto: usd / asset.demoUsdPrice,
    feeCrypto: feeUsd / asset.demoUsdPrice,
    totalCrypto: totalUsd / asset.demoUsdPrice
  };
}
function formatCryptoAmount(value, assetSymbol) {
  const n = Number(value);
  if (!Number.isFinite(n)) return "0";
  const digits = assetSymbol === "BTC" ? 8 : (assetSymbol === "USDT" || assetSymbol === "USDC" ? 4 : 6);
  return n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: digits });
}
function validateIntlBillInput(input) {
  const bill = input || {};
  if (!intlCountryByName(bill.country)) return "Choose a country first.";
  if (INTL_BILL_CATEGORIES.indexOf(bill.category) < 0) return "Choose a bill category first.";
  if (!String(bill.biller || "").trim()) return "Choose or type the biller name first.";
  if (!Number.isFinite(Number(bill.amount)) || Number(bill.amount) <= 0) return "Enter an amount above zero first.";
  if (!String(bill.reference || "").trim()) return "Enter the billing reference or account number first.";
  if (!intlAssetBySymbol(bill.asset)) return "Choose USDT, USDC, BNB, BTC or ETH to pay with.";
  return "";
}
function intlEl(id) {
  return typeof document !== "undefined" ? document.getElementById(id) : null;
}
function renderIntlBillers(list) {
  const sel = intlEl("intl-biller");
  if (!sel) return;
  const prev = sel.value;
  sel.innerHTML = list.map(function (x) { return "<option>" + esc(x) + "</option>"; }).join("");
  if (list.indexOf(prev) >= 0) sel.value = prev;
  toggleIntlOther();
}
function updateIntlBillers() {
  const catEl = intlEl("intl-category");
  const category = catEl ? catEl.value : "Electricity";
  const search = intlEl("intl-biller-search");
  if (search) search.value = "";
  renderIntlBillers(INTL_BILLERS[category] || ["Other biller"]);
  updateIntlEstimate();
}
function filterIntlBillers() {
  const catEl = intlEl("intl-category");
  const category = catEl ? catEl.value : "Electricity";
  const list = INTL_BILLERS[category] || ["Other biller"];
  const search = intlEl("intl-biller-search");
  const q = search ? search.value.trim().toLowerCase() : "";
  if (!q) { renderIntlBillers(list); return; }
  const hits = list.filter(function (x) { return x.toLowerCase().includes(q); });
  renderIntlBillers(hits.length ? hits.concat(hits.indexOf("Other biller") >= 0 ? [] : ["Other biller"]) : ["Other biller"]);
  const sel = intlEl("intl-biller");
  if (hits.length && sel) sel.value = hits[0];
  toggleIntlOther();
}
function toggleIntlOther() {
  const sel = intlEl("intl-biller");
  const other = intlEl("intl-biller-other");
  if (sel && other) other.style.display = sel.value === "Other biller" ? "block" : "none";
}
function updateIntlEstimate() {
  const box = intlEl("intl-estimate");
  const countryEl = intlEl("intl-country");
  const amountEl = intlEl("intl-amount");
  const assetEl = intlEl("intl-asset");
  const currencyEl = intlEl("intl-currency-label");
  const country = countryEl ? intlCountryByName(countryEl.value) : null;
  if (currencyEl) currencyEl.textContent = country ? country.currency : "";
  if (!box) return null;
  const estimate = estimateIntlBill(
    amountEl ? amountEl.value : "",
    countryEl ? countryEl.value : "",
    assetEl ? assetEl.value : "USDT"
  );
  if (!estimate) {
    box.innerHTML = "Enter country, amount and pay with asset to see the demo conversion estimate. Demo rate only, not a live quote.";
    return null;
  }
  box.innerHTML =
    "Bill amount: <b>" + estimate.amount.toLocaleString("en-US", { maximumFractionDigits: 2 }) + " " + esc(estimate.currency) + "</b><br>" +
    "Demo conversion estimate: about <b>" + estimate.usd.toLocaleString("en-US", { maximumFractionDigits: 2 }) + " USD</b> " +
    "at demo rate 1 USD = " + estimate.ratePerUsd.toLocaleString("en-US") + " " + esc(estimate.currency) + " (demo rate only).<br>" +
    "Demo fee (1.5%): <b>" + formatCryptoAmount(estimate.feeCrypto, estimate.asset) + " " + esc(estimate.asset) + "</b><br>" +
    "Total crypto estimate: <b>" + formatCryptoAmount(estimate.totalCrypto, estimate.asset) + " " + esc(estimate.asset) + "</b> " +
    "at demo " + esc(estimate.asset) + " price " + estimate.assetDemoUsdPrice.toLocaleString("en-US") + " USD. Demo only, not a live quote.";
  return estimate;
}
function initIntlBills() {
  const countryEl = intlEl("intl-country");
  if (countryEl && !countryEl.dataset.ready) {
    countryEl.innerHTML = INTL_BILL_COUNTRIES.map(function (c) {
      return "<option value=\"" + esc(c.name) + "\">" + esc(c.name) + " (" + esc(c.currency) + ")</option>";
    }).join("");
    countryEl.value = "Ghana";
    countryEl.dataset.ready = "1";
  }
  const catEl = intlEl("intl-category");
  if (catEl && !catEl.dataset.ready) {
    catEl.innerHTML = INTL_BILL_CATEGORIES.map(function (c) { return "<option>" + esc(c) + "</option>"; }).join("");
    catEl.dataset.ready = "1";
  }
  const assetEl = intlEl("intl-asset");
  if (assetEl && !assetEl.dataset.ready) {
    assetEl.innerHTML = INTL_BILL_ASSETS.map(function (a) { return "<option>" + esc(a.symbol) + "</option>"; }).join("");
    assetEl.dataset.ready = "1";
  }
  updateIntlBillers();
}
function setBillRegion(region) {
  const intl = region === "international";
  const ngPanel = intlEl("bills-nigeria");
  const intlPanel = intlEl("bills-international");
  const ngBtn = intlEl("bills-region-nigeria");
  const intlBtn = intlEl("bills-region-international");
  if (ngPanel) ngPanel.style.display = intl ? "none" : "block";
  if (intlPanel) intlPanel.style.display = intl ? "block" : "none";
  if (ngBtn) { ngBtn.setAttribute("aria-pressed", intl ? "false" : "true"); ngBtn.classList.toggle("active", !intl); }
  if (intlBtn) { intlBtn.setAttribute("aria-pressed", intl ? "true" : "false"); intlBtn.classList.toggle("active", intl); }
  if (intl) initIntlBills();
}
if (typeof document !== "undefined") document.addEventListener("DOMContentLoaded", initIntlBills);

// Pay an international bill, demo only. Same wallet pattern as Nigeria
// bills: sign in first if needed, then a bill confirmation signature.
// No signature, no receipt and no history. Full reference is never
// stored or signed, only the last 4 characters.
let intlBillInFlight = false;
async function payInternationalBill() {
  if (intlBillInFlight) return;
  const out = intlEl("intl-bill-out");
  const btn = intlEl("pay-intl-bill-btn");
  const country = intlEl("intl-country") ? intlEl("intl-country").value : "";
  const category = intlEl("intl-category") ? intlEl("intl-category").value : "";
  let biller = intlEl("intl-biller") ? intlEl("intl-biller").value.trim() : "";
  if (biller === "Other biller") biller = intlEl("intl-biller-other") ? intlEl("intl-biller-other").value.trim() : "";
  const reference = intlEl("intl-ref") ? intlEl("intl-ref").value.trim() : "";
  const amount = parseFloat(intlEl("intl-amount") ? intlEl("intl-amount").value : "");
  const asset = intlEl("intl-asset") ? intlEl("intl-asset").value : "";
  const countryInfo = intlCountryByName(country);
  const currency = countryInfo ? countryInfo.currency : "";
  const problem = validateIntlBillInput({ country, category, biller, amount, reference, asset });
  if (problem) {
    if (out) out.textContent = "International bill not paid. " + problem + " No demo receipt was created.";
    return;
  }
  if (typeof window === "undefined" || !window.ethereum) {
    if (out) out.textContent = "International bill not paid. No wallet found. Open this page in your wallet app browser, or install MetaMask on PC, then tap Pay international bill again. No demo receipt was created.";
    return;
  }
  const estimate = estimateIntlBill(amount, country, asset);
  intlBillInFlight = true;
  if (btn) btn.disabled = true;
  try {
    if (out) out.textContent = isSignedIn()
      ? "Opening your wallet. Sign the ThiqaPay bill confirmation to continue. No receipt until you sign."
      : "Opening your wallet. Connect, accept BNB testnet, and sign the ThiqaPay sign in message. Then sign the bill confirmation. No receipt until you sign.";
    const signer = await ensureSignedInForBill();
    if (!signer) {
      if (out) out.textContent = "International bill not paid. Wallet sign in did not finish. Tap Pay international bill again and sign the ThiqaPay sign in message in your wallet. No demo receipt was created.";
      return;
    }
    if (out) out.textContent = "Opening your wallet. Sign the ThiqaPay bill confirmation for this international bill. Demo only, this signature does not move funds.";
    await confirmBillWithWallet(
      {
        type: category,
        to: biller,
        amount: amount,
        currency: currency,
        country: country,
        asset: asset,
        refLast4: reference.slice(-4)
      },
      signer
    );
    const id = "intl-bill-" + Date.now().toString(36);
    if (out) out.innerHTML =
      "Demo international bill receipt: <b>" + amount.toLocaleString("en-US", { maximumFractionDigits: 2 }) + " " + esc(currency) + "</b> for " +
      esc(category) + " in " + esc(country) + " to " + esc(biller) + ", reference ending " + esc(reference.slice(-4)) +
      ". Pay with estimate <b>" + formatCryptoAmount(estimate.totalCrypto, asset) + " " + esc(asset) + "</b> including demo fee. " +
      "Wallet confirmed. Demo only, no real money moved. Live version: licensed partner converts crypto to local currency and pays the biller locally, " +
      "the biller does not receive crypto. Settlement time is partner dependent, not guaranteed.";
    saveHistory({
      type: "International bill",
      amount,
      currency,
      use: category + " in " + country + " to " + biller + " ending " + reference.slice(-4) + ", pay with " + asset + " demo",
      mode: "International bills demo",
      id,
      status: "Demo paid, wallet confirmed, no real money"
    });
  } catch (e) {
    if (out) {
      out.textContent = e && e.code === 4001
        ? "International bill not paid. You declined the wallet confirmation. Tap Pay international bill again and sign in your wallet to continue. No demo receipt was created."
        : "International bill not paid. " + ((e && e.message) || "Wallet confirmation failed.") + " Tap Pay international bill again. No demo receipt was created.";
    }
  } finally {
    intlBillInFlight = false;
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
  if (typeof setBillRegion === "function") setBillRegion("nigeria");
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

if (typeof module !== "undefined") module.exports = { settlementOutcome, toUsdt, parseAssistantLocal, buildSignInMessage, buildBillConfirmationMessage, utf8ToHex, payBill, connectWallet, isSignedIn, updateConnectWalletVisibility, disconnectWallet, switchWallet, DEFAULT_ASSISTANT_SERVER_URL, ASSISTANT_FETCH_TIMEOUT_MS, ASSISTANT_WAKING_MESSAGE_MS, ASSISTANT_STILL_PREPARING_MESSAGE_MS, assistantServerUrl, assistantDemoLabel, INTL_BILL_COUNTRIES, INTL_BILL_CATEGORIES, INTL_BILLERS, INTL_BILL_ASSETS, INTL_BILL_DEMO_FEE_RATE, intlCountryByName, estimateIntlBill, formatCryptoAmount, validateIntlBillInput, setBillRegion, initIntlBills, updateIntlBillers, filterIntlBillers, updateIntlEstimate, payInternationalBill };
