# ThiqaPay security re-audit, 2027-01-01 transfer update

Scope: transfer from ThiqaPay balance, signed pay links, dust guard,
finalize, escrow recovery, authorization, destination validation,
replay, limits, CSP, secrets. Testnet only. No contract redeploy,
no private keys used. Self-audit, not independent audit.

## Transfer design found and fixed in wording

Deployed finalize sends settled cUSDCMock to the merchant wallet
confidential token balance, and also credits merchantTakings.
merchantTakings is a sealed cumulative total, not a second pot.
Calling takings a withdrawable balance would double count.

New Transfer from ThiqaPay balance spends the merchant confidential
token balance by ERC-7984 confidentialTransfer. Connected merchant
wallet signs and pays BNB testnet gas. Amount stays sealed.
App checks: full checksummed destination, blocks zero, self,
ThiqaPay contract and token contract, exact BigInt amount, 100,000
cUSDCMock pilot cap, explicit address checkbox, confirmation naming
source, destination, chain 97 and gas signer, captured fields locked
during pending transfer, account and chain rechecked before decrypt,
encryption and transaction, spendable confidential balance decrypted
and compared before transfer because ERC-7984 can move less than
requested on short balance, receipt status checked, history saved
only after confirmation with transaction hash as id. Double tap lock
stops duplicate submit from this app. On chain nonce stops replay of
the same signed transaction, encrypted input proof binds sender and
token contract. A second deliberate transfer is a new transaction,
merchant must check history and BscScan before retrying an unclear
result. Residual risk: balance can change between decrypt check and
transfer, token may then move less, receipt alone does not prove
exact amount moved. Mainnet needs transferred handle decryption or
contract accounting that proves exact debit and credit.

## Findings by area

1. Signed links: merchant signs chain, contract, request, reference,
amount, currency, display and merchant. Customer verifies against
on-chain merchant before mint and pay. Tamper blocked. Residual:
unsigned legacy fallback still loads with warning, recipient still
fixed on chain, but amount confusion risk remains. Remove unsigned
fallback before mainnet.
2. Dust: app blocks ExactOnly mismatch, AcceptPartial dust under
1 percent, overpayment. Residual: direct contract call can still
consume open request with dust or wrong amount. Needs contract v2
minimum, retryable escrow or request reopening.
3. Finalize: app merchant only. Contract anyone with proof, funds
only merchant or payer refund, status closed before transfer, no
double finalize. Residual: stranger can force timing and public
outcome, griefing and privacy timing risk. Needs caller restriction
with payer or merchant timeout path.
4. Escrow recovery: no timeout refund in deployed contract. Funds
stay escrowed until finalize succeeds. Highest contract gap with
dust consumption. Needs escrow deadline, payer refund after timeout,
merchant finalize window, emergency pause by multisig.
5. Transfer authorization: only connected signed-in merchant wallet
can sign its own token transfer, no operator approval granted, no
seed or key in app. Residual: compromised wallet equals compromised
balance, no session limit, allowlist, delay or multisig in testnet.
6. Destination: checksum and dangerous target blocks above. Residual:
valid but wrong person address cannot be detected or reversed.
Exchange deposit may not support confidential token, UI warns testnet
wallet only in effect, mainnet needs address book and first small test.
7. Replay: chain nonce, captured fields, double tap lock, history id
transaction hash. Signed pay link has no expiry in signature itself,
request expiry on chain limits use. Transfer confirmation is local,
wallet transaction is authorization.
8. Limits: 100,000 cUSDCMock per request, mint, pay and transfer in
app. No daily or velocity limit, direct contract calls bypass app cap.
Mainnet needs contract and account limits.
9. CSP: object-src none, base-uri self, form-action self, referrer
policy, QR SRI. Residual: script-src and style-src allow unsafe-inline
because single file app uses inline script and handlers, connect-src
allows https and wss broadly for RPC, Zama and assistant. XSS impact
would be high because wallet signing prompts could be spoofed in page.
Mainnet needs external scripts, nonce or hash CSP, narrow connect-src.
10. Secrets: no private key, seed, Fortytwo key in frontend files
checked. Assistant key server environment only, VTpass live disabled
unless explicit server flag. Decrypted takings sessionStorage only.
Residual: localStorage profile, logo, references and history are device
data, shared device risk. PIN and 2FA are app locks, not wallet security.

## Contract v2 required before mainnet money

Spendable balance accounting separate from cumulative takings, exact
debit proof, escrow timeout refund, dust resistant requests, finalize
caller rules, pause and admin multisig, daily limits, allowlisted
destinations option, fuzz, invariant and malicious token tests,
independent audit and bug bounty. Current build is testnet pilot only.
