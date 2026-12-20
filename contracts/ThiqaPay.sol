// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {FHE, ebool, euint64, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaBscConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

/// @notice Minimal ERC-7984 surface ThiqaPay needs.
/// @dev confidentialTransfer returns the amount actually moved. On a short
///      balance it can move less than requested instead of reverting, so
///      ThiqaPay always credits the returned handle, never the request.
interface IERC7984 {
    function confidentialTransfer(address to, euint64 amount) external returns (euint64 transferred);
}

/// @title ThiqaPay
/// @notice Trustworthy merchant payments where amounts stay encrypted.
/// @dev Hackathon testnet prototype for Zama Season 6 on BNB Smart Chain testnet.
///      No real money. Amounts private, addresses and timing public.
///
///      How a payment settles, with no operator approval over anyone's wallet:
///      1. Merchant creates a request with a sealed amount.
///      2. Customer pays by calling confidentialTransferAndCall on the
///         ERC-7984 token (for example cUSDT), sending to this contract with
///         data = abi.encode(requestId). Funds sit in escrow here.
///      3. The callback checks, under FHE, whether the amount actually
///         received equals the sealed request amount. Only that yes or no
///         is made publicly decryptable. The amount itself never is.
///      4. Anyone finalizes with the public decryption proof. Merchant
///         chooses policy at request creation, public before customer pays:
///         ExactOnly releases only on exact amount, AcceptPartial also
///         releases on a positive underpayment. Overpayment always refunds
///         payer. Amount stays sealed, only settle yes or no is public.
contract ThiqaPay is ZamaBscConfig {
    enum SettlementMode {
        ExactOnly,
        AcceptPartial
    }

    enum Status {
        Open,
        Escrowed,
        Paid,
        Refunded,
        Cancelled
    }

    struct PaymentRequest {
        address merchant;
        euint64 sealedAmount;
        euint64 amountReceived;
        ebool paidInFull;
        ebool settleToMerchant;
        SettlementMode mode;
        string currency; // quoted display currency: NGN, USD, USDT, BNB
        string purpose; // transport, ebook, market, shop, freelance
        Status status;
        address payer;
        uint256 createdAt;
        uint256 expiresAt;
    }

    /// @notice ERC-7984 confidential token used for settlement, set at deploy.
    IERC7984 public immutable token;

    uint256 public nextRequestId;
    mapping(uint256 => PaymentRequest) private requests;
    mapping(address => euint64) private merchantTakings;

    event PaymentRequested(uint256 indexed id, address indexed merchant, string currency, string purpose, SettlementMode mode);
    event PaymentEscrowed(uint256 indexed id, address indexed merchant, address indexed payer);
    event PaymentCompleted(uint256 indexed id, address indexed merchant, address indexed payer);
    event PaymentRefunded(uint256 indexed id, address indexed merchant, address indexed payer);
    event PaymentCancelled(uint256 indexed id, address indexed merchant);
    event TakingsUpdated(address indexed merchant);

    constructor(address confidentialToken) {
        require(confidentialToken != address(0), "no token");
        token = IERC7984(confidentialToken);
    }

    function createRequest(
        externalEuint64 encryptedAmount,
        bytes calldata inputProof,
        string calldata currency,
        string calldata purpose,
        SettlementMode mode,
        uint64 ttlSeconds
    ) external returns (uint256 id) {
        // Short public labels only. Names and private notes never go on chain.
        require(bytes(currency).length > 0 && bytes(currency).length <= 8, "currency label");
        require(bytes(purpose).length > 0 && bytes(purpose).length <= 32, "purpose label");
        require(ttlSeconds >= 60 && ttlSeconds <= 7 days, "expiry 1m to 7d");
        euint64 amount = FHE.fromExternal(encryptedAmount, inputProof);
        id = nextRequestId++;
        PaymentRequest storage r = requests[id];
        r.merchant = msg.sender;
        r.sealedAmount = amount;
        r.currency = currency;
        r.purpose = purpose;
        r.mode = mode;
        r.status = Status.Open;
        r.createdAt = block.timestamp;
        r.expiresAt = block.timestamp + ttlSeconds;
        FHE.allowThis(amount);
        FHE.allow(amount, msg.sender);
        emit PaymentRequested(id, msg.sender, currency, purpose, mode);
    }

    function cancelRequest(uint256 id) external {
        PaymentRequest storage r = requests[id];
        require(r.merchant == msg.sender, "not merchant");
        require(r.status == Status.Open, "not open");
        r.status = Status.Cancelled;
        emit PaymentCancelled(id, msg.sender);
    }

    /// @notice ERC-7984 receiver callback. Called by the token after the
    ///         customer's confidentialTransferAndCall moves funds into escrow.
    /// @dev Returning encrypted true keeps the funds in escrow until
    ///      finalizePayment proves paid-in-full or refunds. Reverting here
    ///      reverts the whole transfer, so the payer keeps their funds.
    function onConfidentialTransferReceived(
        address,
        address from,
        euint64 amount,
        bytes calldata data
    ) external returns (ebool) {
        require(msg.sender == address(token), "only token");
        uint256 id = abi.decode(data, (uint256));
        PaymentRequest storage r = requests[id];
        require(r.merchant != address(0), "no request");
        require(r.status == Status.Open, "not open");
        require(block.timestamp <= r.expiresAt, "request expired");
        require(from != r.merchant, "merchant cannot pay self");

        r.status = Status.Escrowed;
        r.payer = from;
        r.amountReceived = amount;
        r.paidInFull = FHE.eq(amount, r.sealedAmount);
        ebool positiveUnderpay = FHE.and(FHE.gt(amount, FHE.asEuint64(0)), FHE.lt(amount, r.sealedAmount));
        r.settleToMerchant = r.mode == SettlementMode.AcceptPartial
            ? FHE.or(r.paidInFull, positiveUnderpay)
            : r.paidInFull;

        FHE.allowThis(amount);
        FHE.allow(amount, r.merchant);
        FHE.allow(amount, from);
        FHE.allowThis(r.paidInFull);
        FHE.allowThis(r.settleToMerchant);
        // Only the yes or no becomes public. The amount stays sealed.
        FHE.makePubliclyDecryptable(r.settleToMerchant);

        emit PaymentEscrowed(id, r.merchant, from);

        ebool accept = FHE.asEbool(true);
        FHE.allowTransient(accept, msg.sender);
        return accept;
    }

    /// @notice Release escrow to the merchant, or refund the payer, using the
    ///         public decryption proof for the paid-in-full check.
    /// @dev Anyone may call this. The proof, not the caller, decides.
    function finalizePayment(uint256 id, bool settleToMerchant, bytes calldata decryptionProof) external {
        PaymentRequest storage r = requests[id];
        require(r.status == Status.Escrowed, "not escrowed");

        bytes32[] memory handles = new bytes32[](1);
        handles[0] = ebool.unwrap(r.settleToMerchant);
        FHE.checkSignatures(handles, abi.encode(settleToMerchant), decryptionProof);

        // Close the request before moving funds, so it can never settle twice.
        r.status = settleToMerchant ? Status.Paid : Status.Refunded;
        address recipient = settleToMerchant ? r.merchant : r.payer;

        FHE.allowTransient(r.amountReceived, address(token));
        euint64 transferred = token.confidentialTransfer(recipient, r.amountReceived);
        FHE.allowThis(transferred);
        FHE.allow(transferred, recipient);

        if (settleToMerchant) {
            // Credit what actually moved, never what was requested.
            // First sale starts from an encrypted zero, never a bare handle.
            euint64 takingsBefore = euint64.unwrap(merchantTakings[r.merchant]) == bytes32(0)
                ? FHE.asEuint64(0)
                : merchantTakings[r.merchant];
            merchantTakings[r.merchant] = FHE.add(takingsBefore, transferred);
            FHE.allowThis(merchantTakings[r.merchant]);
            FHE.allow(merchantTakings[r.merchant], r.merchant);
            emit PaymentCompleted(id, r.merchant, r.payer);
            emit TakingsUpdated(r.merchant);
        } else {
            emit PaymentRefunded(id, r.merchant, r.payer);
        }
    }

    function getRequest(uint256 id) external view returns (
        address merchant, string memory currency, string memory purpose,
        Status status, address payer, uint256 createdAt, SettlementMode mode,
        uint256 expiresAt
    ) {
        PaymentRequest storage r = requests[id];
        return (r.merchant, r.currency, r.purpose, r.status, r.payer, r.createdAt, r.mode, r.expiresAt);
    }

    /// @notice Handles the frontend needs: publicly decrypt settleToMerchant, then
    ///         call finalizePayment with the proof. Amounts stay sealed.
    function paymentProof(uint256 id) external view returns (ebool settleToMerchant, euint64 amountReceived) {
        PaymentRequest storage r = requests[id];
        return (r.settleToMerchant, r.amountReceived);
    }

    function myTakings() external view returns (euint64) {
        return merchantTakings[msg.sender];
    }
}
