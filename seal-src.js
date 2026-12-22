import { ethers } from "ethers";
import { ZamaSDK, bscTestnet } from "@zama-fhe/sdk";
import { createConfig } from "@zama-fhe/sdk/ethers";
import { web } from "@zama-fhe/sdk/web";

const THIQA = "0xde701da6fb8cfbca1bd9ac42f49c72050f8a6f32";
const CTOKEN = "0xbD875FBC6048461f703691793049Da082CeF9e78";
const UTOKEN = "0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC";
const out = document.getElementById("out");
let provider, signer, account, sdk, requestId = localStorage.getItem("thiqapay-seal-request") || "";

function makeReference(){const chars="ABCDEFGHJKLMNPQRSTUVWXYZ23456789";const bytes=new Uint8Array(6);crypto.getRandomValues(bytes);return "THQ-"+Array.from(bytes,b=>chars[b%chars.length]).join("");}
let reference=localStorage.getItem("thiqapay-seal-reference")||makeReference();
function showReference(){localStorage.setItem("thiqapay-seal-reference",reference);document.getElementById("reference").value=reference;}
window.newReference=()=>{reference=makeReference();showReference();log("New reference code <b>"+reference+"</b>");};
function log(msg) { out.innerHTML += "<p>" + msg + "</p>"; }
function txLink(hash) { return '<a href="https://testnet.bscscan.com/tx/' + hash + '">' + hash.slice(0, 10) + "...</a>"; }
async function waitTx(tx, label) { log(label + " sent " + txLink(tx.hash) + " waiting..."); const r = await tx.wait(); log(label + " confirmed, block " + r.blockNumber); return r; }

const thiqaAbi = [
  "function createRequest(bytes32 encryptedAmount, bytes inputProof, string currency, string purpose, uint8 mode, uint64 ttlSeconds) returns (uint256)",
  "function nextRequestId() view returns (uint256)",
  "function getRequest(uint256 id) view returns (address merchant, string currency, string purpose, uint8 status, address payer, uint256 createdAt, uint8 mode, uint256 expiresAt)",
  "function paymentProof(uint256 id) view returns (bytes32 settleToMerchant, bytes32 amountReceived)",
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

async function connect() {
  if (!window.ethereum) throw new Error("Install MetaMask first");
  await window.ethereum.request({ method: "eth_requestAccounts" });
  try { await window.ethereum.request({ method: "wallet_switchEthereumChain", params: [{ chainId: "0x61" }] }); }
  catch (e) { await window.ethereum.request({ method: "wallet_addEthereumChain", params: [{ chainId: "0x61", chainName: "BNB Smart Chain Testnet", rpcUrls: ["https://data-seed-prebsc-1-s1.binance.org:8545"], nativeCurrency: { name: "tBNB", symbol: "tBNB", decimals: 18 }, blockExplorerUrls: ["https://testnet.bscscan.com"] }] }); }
  provider = new ethers.BrowserProvider(window.ethereum);
  signer = await provider.getSigner();
  account = await signer.getAddress();
  const config = createConfig({ chains: [bscTestnet], relayers: { [bscTestnet.id]: web() }, ethereum: window.ethereum });
  sdk = new ZamaSDK(config);
  document.getElementById("wallet").textContent = "Connected " + account + " on BNB testnet";
  log("Connected <b>" + account + "</b>");
  return account;
}
async function ensure() { if (!signer) await connect(); }
function amountMicro() {
  const v = Number(document.getElementById("amount").value);
  if (!v || v <= 0) throw new Error("Enter amount");
  return BigInt(Math.round(v * 1000000));
}

window.sealConnect = async () => { try { await connect(); } catch (e) { log("Error: " + (e.shortMessage || e.message)); } };

window.createSealed = async () => {
  try {
    await ensure();
    const micro = amountMicro();
    log("Encrypting amount with Zama FHE. MetaMask will pop up after encryption, please wait and tap once only...");
    const enc = await sdk.encrypt({ values: [{ value: micro, type: "euint64" }], contractAddress: THIQA, userAddress: account });
    const thiqa = new ethers.Contract(THIQA, thiqaAbi, signer);
    const before = await thiqa.nextRequestId();
    const mode = Number(document.getElementById("mode").value);
    const tx = await thiqa.createRequest(enc.encryptedValues[0], enc.inputProof, "USDT", reference, mode, 3600);
    await waitTx(tx, "Sealed request");
    requestId = before.toString();
    localStorage.setItem("thiqapay-seal-request", requestId);
    document.getElementById("request").value = requestId;
    log("<b>Sealed request created. Reference " + reference + ", on-chain Request ID " + requestId + "</b>. Now switch MetaMask to a second account, customer, connect again, then pay.");
  } catch (e) { log("Error: " + (e.shortMessage || e.message)); }
};

window.getTestTokens = async () => {
  try {
    await ensure();
    const rid = document.getElementById("request").value.trim();
    if (rid !== "") {
      const thiqa = new ethers.Contract(THIQA, thiqaAbi, signer);
      const req = await thiqa.getRequest(BigInt(rid));
      if (req[0].toLowerCase() === account.toLowerCase()) throw new Error("Switch MetaMask to customer account first, connect again, then mint and wrap. Merchant account cannot pay self.");
    }
    const micro = amountMicro() * 2n;
    const usdc = new ethers.Contract(UTOKEN, erc20Abi, signer);
    await waitTx(await usdc.mint(account, micro), "Mint USDCMock");
    await waitTx(await usdc.approve(CTOKEN, micro), "Approve wrap");
    const ctoken = new ethers.Contract(CTOKEN, tokenAbi, signer);
    await waitTx(await ctoken.wrap(account, micro), "Wrap to cUSDCMock");
    log("<b>Test cUSDCMock ready in customer wallet.</b> Now pay sealed request.");
  } catch (e) { log("Error: " + (e.shortMessage || e.message)); }
};

window.paySealed = async () => {
  try {
    await ensure();
    requestId = document.getElementById("request").value.trim();
    if (requestId === "") throw new Error("Enter request ID");
    const micro = amountMicro();
    log("Encrypting customer payment amount. MetaMask will pop up after encryption, please wait...");
    const enc = await sdk.encrypt({ values: [{ value: micro, type: "euint64" }], contractAddress: CTOKEN, userAddress: account });
    const data = ethers.AbiCoder.defaultAbiCoder().encode(["uint256"], [BigInt(requestId)]);
    const ctoken = new ethers.Contract(CTOKEN, tokenAbi, signer);
    const tx = await ctoken.confidentialTransferAndCall(THIQA, enc.encryptedValues[0], enc.inputProof, data);
    await waitTx(tx, "Sealed payment to escrow");
    log("<b>Payment escrowed, amount sealed.</b> Now finalize with public proof.");
  } catch (e) { log("Error: " + (e.shortMessage || e.message)); }
};

window.finalizeSealed = async () => {
  try {
    await ensure();
    requestId = document.getElementById("request").value.trim();
    const thiqa = new ethers.Contract(THIQA, thiqaAbi, signer);
    const proof = await thiqa.paymentProof(BigInt(requestId));
    log("Asking Zama KMS for settle proof, only yes or no is revealed...");
    const res = await sdk.decryption.decryptPublicValues([proof[0]]);
    const settle = Boolean(res.clearValues[proof[0]]);
    log("Settle to merchant: <b>" + settle + "</b>");
    const tx = await thiqa.finalizePayment(BigInt(requestId), settle, res.decryptionProof);
    await waitTx(tx, "Finalize");
    const req = await thiqa.getRequest(BigInt(requestId));
    const statuses = ["Open", "Escrowed", "Paid", "Refunded", "Cancelled"];
    log("<b>Done. Request " + requestId + " status: " + statuses[Number(req[3])] + "</b>. Amount stayed sealed.");
  } catch (e) { log("Error: " + (e.shortMessage || e.message)); }
};

const qs=new URLSearchParams(location.search);
if(qs.get("reference")){reference=qs.get("reference");localStorage.setItem("thiqapay-seal-reference",reference);}
if(qs.get("request")){requestId=qs.get("request");localStorage.setItem("thiqapay-seal-request",requestId);}
if(qs.get("amount"))document.getElementById("amount").value=qs.get("amount");
showReference(); if (requestId) document.getElementById("request").value = requestId;
