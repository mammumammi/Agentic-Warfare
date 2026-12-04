# User-Side Checklist (Agentic Warfare)

1. **`.env` Keys & Secrets** (copy `.env.example` → `.env`):
   - `SEPOLIA_RPC_URL` (Sepolia RPC endpoint)
   - `DEPLOYER_PRIVATE_KEY` (funded Sepolia wallet for Bloxchain `BasicFactory` mint, bounty deposit, ENS subnames)
   - `GEMINI_API_KEY` and/or `ANTHROPIC_API_KEY` (plus `BYOA_ENDPOINT` if using HTTP BYOA)
   - *(Stretch – Tachi)*: `TACHI_PRIVATE_KEY` (Schnorr key) funded at `faucet.tachibtc.com/signet`
2. **Bloxchain**:
   - Confirm **"OK"** to install `@bloxchain/sdk` + `@bloxchain/contracts` + `viem` and mint the governed `BasicAccount`.
   - At submission: complete `FEEDBACK.md` and the Bloxchain feedback form.
3. **ENS (Sepolia)**:
   - Control a Sepolia ENS name for live agent subname resolution.
