import { existsSync } from "node:fs";
import { getOfficialBasicFactoryAddress, mintGovernedAccountAndDeposit } from "./bloxchain.js";

if (existsSync("../.env")) {
  process.loadEnvFile("../.env");
}

async function main() {
  const factoryAddr = await getOfficialBasicFactoryAddress();
  console.log("Official Sepolia BasicFactory:", factoryAddr);

  if (!process.env.SEPOLIA_RPC_URL || !process.env.DEPLOYER_PRIVATE_KEY) {
    console.log("SKIPPED live Sepolia mint/deposit: set SEPOLIA_RPC_URL and DEPLOYER_PRIVATE_KEY in .env");
    return;
  }

  const res = await mintGovernedAccountAndDeposit({ bountyEth: "0.0001" });
  console.log("Governed BasicAccount:", res.accountAddress);
  console.log("Mint tx:", `https://sepolia.etherscan.io/tx/${res.mintTxHash}`);
  console.log("Deposit tx:", `https://sepolia.etherscan.io/tx/${res.depositTxHash}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
