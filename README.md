# Agentic Warfare

> "Agents build. Agents attack. Only proven exploits pay."

## Structure
- `/contracts`: Foundry project (`evm_version = "cancun"`)
- `/backend`: TypeScript API & sandboxed forge/Slither runner
- `/frontend`: Next.js + Tailwind dashboard (Arena, Barracks, League, Vault)
- `/samples`: Sample Solidity targets (`vulnerable_reentrancy.sol`, `safe_vault.sol`)
- `/docs`: Integration notes and architecture docs

## Real vs mocked
- **Real**: Monorepo scaffold, `samples/vulnerable_reentrancy.sol`, `samples/safe_vault.sol`, `CHAIN_CONFIG.ts`, `.env.example`, Foundry + Slither tooling.
- **Mocked / Pending**: Arena/Barracks/League/Vault UI data, Bloxchain BasicFactory/Account integration, ENS Sepolia resolution, LLM/BYOA agent execution.
