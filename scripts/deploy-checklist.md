# ThiqaPay deploy checklist, BNB testnet chain 97

Do not deploy until all checked:
- [x] Official settlement token verified 2026-12-20: cUSDCMock 0xbD875FBC6048461f703691793049Da082CeF9e78, no cUSDT wrapper on BSC testnet
- [x] @fhevm/solidity 0.14.9 with BNB support, ZamaBscConfig resolves
- [x] Contract compiles clean 2026-12-20, bytecode 8,540 bytes, npm run compile
- [ ] Deployer wallet has free tBNB, user signs himself, Muse holds no key
- [ ] Constructor argument is official cUSDCMock address only
- [x] Deployed 2026-12-20: 0xde701da6fb8cfbca1bd9ac42f49c72050f8a6f32 https://testnet.bscscan.com/address/0xde701da6fb8cfbca1bd9ac42f49c72050f8a6f32
- [ ] Set THIQA_CONFIG in app.js, test createRequest, pay, finalize with test funds
- [ ] Underpay test refunds payer, exact pay releases merchant, overpay refunds
- [ ] Expired request cannot be paid, merchant first sale takings decrypt correctly
- [ ] Run node --test tests/thiqapay.test.mjs, all pass
- [ ] Fill HackQuest fields only after deploy, user chose wait
- Faucet note 2026-12-20: deploy.html is now self-contained, bytecode embedded and matched to build/ThiqaPay.json, no separate build file needed. If tBNB is zero, do not buy BNB. BNB Chain docs route: official Telegram @bnbchain_official_bot or Discord, up to 0.3 tBNB per day, message "I would like to get tBNB to my wallet 0xYOUR_ADDRESS". Never send private key or recovery phrase.
