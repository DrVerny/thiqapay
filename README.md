# ThiqaPay

ثقة, trust.

Merchants buy, sell and receive cryptocurrency in local or international currency, for transport, e-book stores, markets and shops. Amounts and merchant takings stay encrypted with Zama FHE.

Built for Zama Developer Program Mainnet Season 6, BNB Chain Privacy Hackathon. Deadline January 15, 2027.

## Status
ThiqaPay deployed on BNB Smart Chain testnet: 0xde701da6fb8cfbca1bd9ac42f49c72050f8a6f32
Explorer: https://testnet.bscscan.com/address/0xde701da6fb8cfbca1bd9ac42f49c72050f8a6f32
App: https://drverny.github.io/thiqapay/
Code: https://github.com/DrVerny/thiqapay

Hackathon testnet prototype. No real money, no licence, demo exchange rates.
Amounts private, addresses and timing public. No names on chain.

Settlement token is Zama official cUSDCMock on BNB Smart Chain testnet,
0xbD875FBC6048461f703691793049Da082CeF9e78, ERC-7984, 6 decimals, underlying
USDCMock 0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC, rate 1, verified on
chain 97 on 2026-12-20 from Zama official BSC testnet post. There is no cUSDT
wrapper on BSC testnet. cUSDT is the hackathon prize currency, not the test
settlement token. NGN and USD on a request are quoted display currencies.
On-chain conversion is not built yet, so do not claim it.

## How a payment settles
1. Merchant creates a request with a sealed amount and an expiry, 1 minute to 7 days. Demo QR expires in 15 minutes. Expired requests cannot be paid.
2. Customer pays with confidentialTransferAndCall on the ERC-7984 token,
   sending to ThiqaPay with data = abi.encode(requestId). Funds sit in escrow.
   No operator approval over the customer's wallet is ever needed.
3. ThiqaPay checks under FHE whether the amount actually received equals the
   sealed request. Only that yes or no is publicly decryptable.
4. The deployed contract finalize function can be called by anyone with the
   decryption proof, but ThiqaPay app blocks finalize unless the connected
   wallet is the merchant wallet that created the request. Paid in full releases escrow
   to the merchant and credits encrypted takings with what actually moved.
   Merchant chooses policy before customer pays: ExactOnly refunds underpay,
   AcceptPartial releases a positive underpayment to merchant. Overpayment
   always refunds payer. Policy is public, amount stays sealed. Unique
   merchant-choice settlement, no silent partial payment.

## Demo audit fixes, 2026-12-28
The BNB testnet demo now derives the created Request ID from the verified
PaymentRequested receipt event, filtered to the ThiqaPay contract and checked
against merchant, reference, quoted currency and settlement policy. The
customer link and QR are built and saved only after that verification.
Customer mint and pay reject nonexistent, expired, closed or mismatched
requests, compare link reference and quoted display currency with the chain,
require settlement currency cUSDCMock, reject repeated pay-link fields and
show the full merchant wallet that created the request. Customer amount entry
uses exact BigInt decimal parsing, maximum 6 decimal places and the same
100,000 cUSDCMock pilot cap as merchant Receive. Merchant create, finalize and
decrypt, and customer mint, pay and finalize recheck BNB testnet chain 97 and
the captured signed account immediately before wallet transactions. Pending
mint and pay capture their request, amount, expected link details and payer
account, lock the payment fields and ignore stale status responses. Log and
free-text rendering escape wallet, RPC, error, exchange and stored-logo
values. The QRCodeJS script is pinned with Subresource Integrity.

The assistant server has a per-client rate limit, a global concurrency cap
and a daily Laser Blue call limit. VTpass live calls stay disabled unless
ALLOW_LIVE_VTPASS is explicitly set to true on the server. Do not enable it
for this demo.

Security hardening 2027-01-01, testnet only, no contract redeploy: merchant
wallet signs the exact pay link fields after create, customer app verifies
the signer against the on-chain merchant before mint and pay, tampered amount
or merchant links are blocked, unsigned legacy links load with a warning.
Exact only amount lock, Accept partial dust floor at 1 percent, overpayment
blocked in app before mint and pay. Pilot cap lowered to 100,000 cUSDCMock.
Content Security Policy and referrer policy added, security.html page linked
in app, status check shows payer, expiry and signed or unsigned link state.
156 tests pass.

Transfer and re-audit 2027-01-01: Transfer from ThiqaPay balance in
Exchange panel spends settled merchant confidential token balance by
ERC-7984 confidentialTransfer. Connected merchant wallet signs and
pays gas. Sealed takings is cumulative total, not spendable twice.
Destination checksum and dangerous target blocks, spendable balance
decrypt check, captured locked fields, 100,000 cap, receipt checked.
Full self-audit in security-reaudit-2027-01-01.md. 160 tests pass.

These are demo-critical fixes, not a mainnet safety claim. Remaining limits
include amount visible to anyone with the
link, no escrow timeout or refund recovery path in the deployed contract,
partial-token-transfer and malicious-token risks, immutable token trust,
no production merchant authentication or payment-intent binding for bills,
no licensed conversion partner, no Solidity fuzz or invariant suite, and no
independent professional audit or public bug bounty yet. Significant mainnet
merchant funds need those items, production deployment controls
and a fresh contract review before launch.

## Builder
Moshood Sodiq Olasunkanmi, Lagos, Nigeria. THE LAST SIGNAL submitted Zama Season 5, December 13, 2026.

## Screens, one joined app, merchant and customer pay
ThiqaPay is one joined app, index.html, one download. First open with no
saved mode and no pay link shows two big choices, I am a merchant and
I am paying. The choice is saved on the device as thiqapay-mode and
remembered next open. A Merchant and Customer pay toggle at the top
switches mode any time, so the person slides between sides in the
same app.

Merchant mode has Home, Receive, Exchange, Bills, Assistant, History
and Settings panels moving horizontally. Receive creates the sealed
request with amount, currency, use, merchant policy and an
auto-generated alphanumeric reference, converts the amount with exact decimal arithmetic, rejects sealed requests above 100,000 cUSDCMock pilot limit before wallet or chain, encrypts the amount with Zama
FHE and calls createRequest. It then shows the Request ID, reference,
customer pay link under the QR with a Copy link button. Each created
request gets a fresh reference, and a fresh reference is ready for the
next request. The link and QR open customer pay mode in
this same app and carry Request ID, reference and the amount to pay,
for example index.html?mode=customer&request=ID&reference=REF&amount=3.225806&currency=cUSDCMock&display=5000%20NGN,
so the customer sees what to pay. Anyone with the link or QR can see the
amount to pay. The amount stays sealed on chain, public proof is only
Paid or Refunded. Customer may switch payer wallet if the first wallet cannot pay; switching payer never changes the merchant recipient fixed on chain at request creation. Merchant finalize proof is also in Receive and is blocked unless the connected wallet is the same merchant wallet that created the request, and
Decrypt my balance is on Home, decrypting sealed takings in merchant
mode for that tab session only. After one wallet decrypt, the standard eye
icon hides and shows the decrypted number freely for that tab session,
without another wallet signature. The takings remain encrypted on BNB chain in the ThiqaPay contract; Home shows an on-chain proof label with the encrypted takings handle after decrypt, and plain balance is never stored on chain. Interface icons are standard inline SVG symbols,
not emoji. Merchant sign in is the merchant mode
Connect wallet sign in, the merchant Connect wallet buttons hide once
signed in.

Customer pay mode opens on the paste box first, with Scan merchant QR below as the alternative. A successful scan shows the scanned link, fills the paste box, applies it automatically and slides to Connect. Customer pay mode moves horizontally like merchant mode: panel 1
Paste link first, then Amount to pay, then Scan merchant QR, panel 2 Connect plus mint exact, panel
3 Pay sealed plus finalize/status, with bottom step nav and vertical
scroll inside each panel. Buttons and inputs do not start swipe
tracking. Opening a merchant QR or link skips the role choice and
opens customer pay mode with the amount shown.
A big Amount to pay card under the paste box shows the exact cUSDCMock amount, with the original
display amount when the merchant sent one, and the amount input is
prefilled exact. The customer can still edit it, for example a
partial payment where the merchant policy allows it. The customer can
also scan the merchant QR code with the rear camera (BarcodeDetector
where the browser has it, video decoded on the device and never
uploaded) or paste the pay link, or type the Request ID. A pasted or
scanned amount is validated as a positive decimal with maximum 6
decimal places, shown and prefilled, and kept in the address bar.
With no amount in the link, the screen says to enter the amount the
merchant told them. There the customer connects and signs in, the
customer Connect wallet button hides once signed in, mints and wraps
the exact amount, pays sealed, checks request status and can finalize
proof. No merchant create or decrypt in customer pay mode, and
merchant cannot pay self. Merchant mode hides customer panels and
nav, customer pay mode hides merchant panels and nav. Dark and light
mode are interlinked across both modes.

Old pay.html links redirect to index.html?mode=customer keeping
request, reference and the amount to pay. Old seal.html customer
links do the same, seal decrypt links go to merchant mode Home,
index.html?mode=merchant#home.

Bundles, all esbuild IIFE: npm run build:merchant writes merchant.js
from merchant-src.js, npm run build:pay writes pay.js from
pay-src.js. Both load in index.html and share thiqa-seal-core.mjs for
wallet sign in, hide Connect wallet and finalize retry. seal-src.js
and seal.js stay in the repo for history.

## Run prototype
Open index.html in a browser, choose I am a merchant or I am paying.
Wallet connect switches to BNB testnet chain 97 and pops the ThiqaPay
sign in message. Create a sealed request in Receive in merchant mode,
open the customer pay link in a second wallet account, it opens
customer pay mode in the same app, mint and wrap the exact amount,
pay sealed, then finalize in Receive or in customer pay mode.
Test tokens only, no real money.

## Contract
contracts/ThiqaPay.sol - sealed payment requests, ERC-7984 escrow settlement,
paid-in-full proof, encrypted merchant takings. Constructor takes the
ERC-7984 token address. Compiled clean 2026-12-20 against real
@fhevm/solidity 0.14.9 with ZamaBscConfig, bytecode 8,540 bytes, run
npm run compile. Deploy from deploy.html with MetaMask on BNB testnet, builder
signs himself, no private key in code.

## Transaction history
Device-private history with one record per request. Creating a request opens
the record, paying updates that same record with requested amount, paid
amount, any remaining amount, policy and settlement status, so no stale open
entry is left beside a separate payment entry. A settled request cannot be
recorded twice on the same device. Amounts stay only on the user device. On
chain after deploy, PaymentRequested, PaymentEscrowed, PaymentCompleted and
PaymentRefunded events give public proof with sealed amounts. Merchant
decrypts own takings privately.

Demo settlement test: in customer pay mode, change the amount to pay. Exact
amount settles to merchant. A lower amount settles only under AcceptPartial
and refunds under ExactOnly. A higher amount always refunds. Demo mode moves
no real money.

## Merchant pay bills
Merchant can pay electricity, airtime, data, cable TV, school fees, transport, shop rent and supplier bills from takings. Demo mode only until a licensed bill payment partner is connected, merchant balance is checked under FHE, and receipt is confirmed by provider. History stores only last 4 digits of meter or account number.

Bills panel also has an International bills demo: country and local currency, bill category, searchable demo biller catalogue plus Other biller, amount in local currency, billing reference, and pay with USDT, USDC, BNB, BTC or ETH with a demo conversion estimate, demo fee and total crypto estimate. Demo catalogue only, not live biller coverage. Demo only, no real money moved. Live version: a licensed partner converts crypto to local currency and pays the biller locally, the biller does not receive crypto, and settlement time is partner dependent, not guaranteed. Wallet confirmation signature pops up like Nigeria bills, and history stores only the last 4 characters of the reference.

## Thiqa assistant, Laser Blue server side
Merchant types bill request in plain words, assistant prepares bill form, merchant confirms before payment. The assistant never pays.

Laser Blue is wired server side only. server/bills-server.mjs calls the OpenAI-compatible Fortytwo endpoint https://api.fortytwo.network/v1/chat/completions with model fortytwo/laser-blue. The key is read only from the FORTYTWO_API_KEY server environment variable. It is never in index.html, app.js or GitHub, and it must never be pasted in chat or in the app.

The server asks Laser Blue for strict JSON only with region nigeria or international. Nigeria fields are billType, provider, amountNGN, number, schoolKind and schoolName. International fields are country, category, biller, local amount, reference and pay-with asset. The server validates types, providers, school kinds, countries, categories and assets against safe lists and checks amount and reference shape. A bare international bills request opens International bills and asks for the missing country, biller, reference and amount instead of preparing a Nigeria electricity bill. The request sets reasoning_effort to none and max_tokens to 200, because bill extraction is a short JSON task and the Fortytwo defaults, medium reasoning and model max tokens, can make Laser Blue think for a very long time. Each Laser Blue try waits up to 60 seconds, guarded across the fetch and reading the JSON body, so the server always answers even if a try hangs. A timeout or unreachable Laser Blue request retries once. Only after a real failure, such as Laser Blue still unreachable after retrying, invalid JSON, an unknown provider, an API error, no key or an offline server, does the app use the separate on-device demo parser and label it honestly.

The Render server at https://thiqapay-assistant.onrender.com is the default assistant server on every device. A saved custom URL overrides it, and clearing the custom URL returns to the default. The frontend waits up to 150 seconds so Render wake up plus two 60 second Laser Blue tries can finish, showing preparing and waking status while it waits.

Setup steps for the builder:
1. Deploy server/bills-server.mjs on a Node server host. It needs no packages. Start command: node server/bills-server.mjs. The host sets PORT.
2. On that server host only, in its environment settings, set FORTYTWO_API_KEY to the Fortytwo key, FORTYTWO_MODEL to fortytwo/laser-blue, FORTYTWO_BASE_URL to https://api.fortytwo.network/v1 and ALLOWED_ORIGIN to https://drverny.github.io. See server/.env.example for names only, no secret values.
3. Open the server health page, /health. It should say Laser Blue server key set. It never prints the key.
4. In ThiqaPay, open Assistant. The default Render server is already filled in. Only paste a different assistant server URL for a custom override, and paste the server URL only, never the API key.
5. Test with a plain bill message. Wait while it says preparing or waking. The result should say Laser Blue server prepared this, then check the form and confirm yourself before any payment.

## Bills server, sandbox ready
server/bills-server.mjs runs with plain Node, no packages. Without keys it is
mock mode and moves no money. Endpoints: GET /health, POST
/api/assistant/parse, POST /api/bills/verify, POST /api/bills/pay. Payment
refuses without merchant confirm true. Assistant and bills POST endpoints are
rate limited, assistant work has a concurrency cap and a daily Laser Blue
call limit, and VTpass live calls remain disabled unless ALLOW_LIVE_VTPASS is
explicitly true. Keep it false until merchant authorization, payment binding,
limits, idempotency, reconciliation and a kill switch exist. VTpass sandbox base is
https://sandbox.vtpass.com/api, verify is /merchant-verify, pay is /pay with
request_id, serviceID, billersCode, variation_code and naira amount. Keys go
in server environment only, see server/.env.example, never in app.js or
GitHub. Only AEDC, EEDC and PHED service IDs are mapped from public VTpass
docs so far, other providers pass serviceID from VTpass docs or dashboard.
Bill partner settles in naira, so the demo bill form now accepts NGN only.
Fortytwo Laser Blue base URL, model and key come from server environment
only. Local demo parser is only the fallback after Laser Blue cannot be
reached or its reply cannot be used. Next step is his own VTpass sandbox
account, email, phone and password entered by him, then sandbox keys into
server environment.

## Tests
Run `node --test tests/*.test.mjs`. The suite has 152 passing tests. Tests cover exact, partial,
exact-only refund, overpay refund, demo rate conversion, assistant meter
parsing, Laser Blue success with a mocked fetch, 60 second timeout with one unreachable retry, invalid JSON fallback, no key fallback, default assistant server, no key in the frontend, bills payment refusal without merchant confirm,
receipt-derived Request IDs, nonexistent and mismatched customer requests,
exact customer amount caps, wallet chain and account rechecks, safe log
rendering, assistant rate and spend guards, and disabled VTpass live calls. Contract compiled clean 2026-12-20 against real @fhevm/solidity 0.14.9 after
adding request expiry and encrypted zero takings for a merchant first sale.
