// Transfer from ThiqaPay balance, testnet.
// Finalize already sends settled cUSDCMock to the merchant wallet
// confidential token balance. merchantTakings in ThiqaPay contract is
// a sealed cumulative total, not a second pot of money. Transfer
// therefore spends the merchant confidential token balance, signed by
// the connected merchant wallet, which also pays BNB testnet gas.
// It must never be described as withdrawing takings twice.
import { ethers } from "ethers";
import { THIQA, CTOKEN, ZERO_ADDRESS, microFromValue, formatMicro } from "./thiqa-seal-core.mjs";

export function validateTransferDestination(value, fromAccount) {
  const text = String(value || "").trim();
  if (!/^0x[0-9a-fA-F]{40}$/.test(text)) {
    throw new Error("Paste a full BNB testnet wallet address, 0x plus 40 characters. Check every character.");
  }
  let destination;
  try { destination = ethers.getAddress(text); }
  catch (e) { throw new Error("That wallet address checksum is wrong. Copy it again from the destination wallet, do not type it by hand."); }
  const lower = destination.toLowerCase();
  if (lower === ZERO_ADDRESS) throw new Error("Destination cannot be the zero address. Funds sent there cannot be recovered.");
  if (fromAccount && lower === String(fromAccount).toLowerCase()) {
    throw new Error("Destination is your own connected merchant wallet. Choose a different wallet to transfer to.");
  }
  if (lower === THIQA.toLowerCase()) throw new Error("Destination is the ThiqaPay contract. Do not transfer balance there, it has no withdrawal for direct transfers.");
  if (lower === CTOKEN.toLowerCase()) throw new Error("Destination is the cUSDCMock token contract. Choose a person or exchange wallet address instead.");
  return destination;
}

export function validateTransfer({ destination, amountText, fromAccount, spendableMicro }) {
  const to = validateTransferDestination(destination, fromAccount);
  const micro = microFromValue(amountText);
  if (spendableMicro != null && BigInt(spendableMicro) < micro) {
    throw new Error("Not enough spendable cUSDCMock in your ThiqaPay balance. Spendable: " +
      formatMicro(BigInt(spendableMicro)) + " cUSDCMock. Sealed takings total can be higher, takings is a cumulative total, not spendable money twice.");
  }
  return { to, micro, amountText: formatMicro(micro) };
}

export function transferConfirmationText({ to, micro, fromAccount }) {
  return "Transfer " + formatMicro(micro) + " cUSDCMock from your ThiqaPay balance\n" +
    "From merchant wallet: " + fromAccount + "\n" +
    "To destination wallet: " + to + "\n" +
    "Network: BNB testnet chain 97\n" +
    "Your connected wallet signs and pays gas. Amount stays sealed on chain. " +
    "Check the full destination address. A wrong address cannot be reversed.";
}
