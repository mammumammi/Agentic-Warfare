import { resolveAgentEns } from "./ens.js";

async function main() {
  const testName = process.env.ENS_TEST_NAME;
  if (!process.env.SEPOLIA_RPC_URL || !testName) {
    console.log("SKIPPED live Sepolia ENS test: set SEPOLIA_RPC_URL and ENS_TEST_NAME in .env");
    return;
  }
  const res = await resolveAgentEns(testName);
  console.log(`Resolved ${testName}:`, res);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
