# Integration Notes

## (a) Bloxchain (`@bloxchain/sdk`, `@bloxchain/contracts`, `viem`)
- **Supported networks & official addresses**: Published in `@bloxchain/contracts` (`official-deployed-addresses.json`) via CreateX deterministic deployments across live mainnets/testnets; custom/unlisted chains require manual deployment. (Source: https://github.com/PracticalParticle/Bloxchain-Protocol)
- **BasicFactory mint flow**: Instantiate `new BasicFactory(publicClient, walletClient, factoryAddress, chain, gasLimit)` and call `factory.cloneBlox({ initialOwner, broadcaster, recovery, timeLockPeriodSec }, { from: owner })`; extract deployed `BasicAccount` via `factory.cloneAddressFromReceipt(await minted.wait())`. (`CopyBlox` is deprecated.) (Source: https://www.npmjs.com/package/@bloxchain/sdk)
- **Roles & permissions**: `BasicAccount` composes `EngineBlox` -> `BaseStateMachine` -> `SecureOwnable`, `RuntimeRBAC`, `GuardController`, `Account` with `initialOwner`, `broadcaster`, and `recovery` roles + configurable `timeLockPeriodSec` (1–90 days). (Source: https://github.com/PracticalParticle/Bloxchain-Protocol)
- **Hold/review flow**: Multi-phase lifecycle (`request` -> `approve` -> `sign` -> `execute`). Sensitive ops use `_requestTransaction` / `requestTransaction` to log open requests, held until time-lock + approvals clear, then executed via `execute` / `GuardController`. (Source: https://github.com/PracticalParticle/Bloxchain-Protocol)
- **ALLOWED vs REJECTED actions**: An **ALLOWED** action completes `requestTransaction` -> approval/time-lock -> `execute` (or permitted role call) and succeeds on-chain; a **REJECTED** action (e.g., unauthorized caller, unapproved request, or premature `execute` before `timeLockPeriodSec`) reverts via `GuardController` / `RuntimeRBAC` / `EngineBlox` state-machine checks. (Source: https://github.com/PracticalParticle/Bloxchain-Protocol)

## (b) ENS (ENSIP-25/26/28/31 & ENSv2 on Sepolia)
- **Standards**: ENSIP-25 (AI Agent Registry ENS Name Verification), ENSIP-26 (Agent Text/Identity Records for Discovery), ENSIP-28 (ENS Name Owned Accounts), ENSIP-31 (Payment Preferences). (Source: https://docs.ens.domains)
- **ENSv2 Sepolia subname registration**: ENSv2 uses per-name subregistries with Enhanced Access Control (EAC) and `PermissionedResolver`s; subnames can be registered via custom subregistries, `@ensdomains/ens-cli`, or `ensjs` (v5.2.5+). (Source: https://docs.ens.domains)
- **Exact text record calls (`viem`)**: Discover resolver via `publicClient.getEnsResolver({ name: normalize(subname) })`, DNS-encode with `packetToBytes(normalize(subname))`, and call `setText(bytes name, string key, string value)` on `PermissionedResolver` (or `setText(bytes32 node, string key, string value)` on legacy v1 `PublicResolver`) via `simulateContract` + `writeContract`. (Source: https://docs.ens.domains)

## (c) Tachi (`@tachibtc/tachi-sdk-ts`)
- **Deploy / Call / Simulate**: `client.evmCall({ from, to, data })` (omit `to` to simulate a deploy and estimate gas; returns `{ status, gas_used, return_data, logs, error }` where `status: 0` indicates revert). Nonce fetched via `client.getEvmNonce(pubKey)`, bytecode via `client.getEvmCode(address)`. (Source: https://docs.tachibtc.com/evm)
- **Receipts**: `const receipt = await client.getEvmReceipt(await evmTxHash(signed))`; check `receipt.status === 1` (not just submission), read `receipt.contract_address` and `receipt.gas_used`. (Source: https://docs.tachibtc.com/evm)

## (d) Local Environment Skills & Tools
- **`slither`**: Not available (`which slither` returned not found).
- **`pashov` & `quillshield`**: Not loaded in this environment's skill list, and `docs/skills/` does not exist locally.
