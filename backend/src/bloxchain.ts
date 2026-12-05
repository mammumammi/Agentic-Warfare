import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { createPublicClient, createWalletClient, http, parseEther, type Address } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { BasicFactory } from "@bloxchain/sdk";

const require = createRequire(import.meta.url);

export async function getOfficialBasicFactoryAddress(): Promise<Address> {
  const pkgPath = require.resolve("@bloxchain/contracts/official-deployed-addresses.json");
  const raw = await readFile(pkgPath, "utf8");
  const data = JSON.parse(raw) as {
    catalog?: { contracts?: { BasicFactory?: { address?: string } } };
  };
  const addr = data.catalog?.contracts?.BasicFactory?.address;
  if (!addr) {
    throw new Error("BasicFactory address not found in official-deployed-addresses.json");
  }
  return addr as Address;
}

export async function mintGovernedAccountAndDeposit(params: {
  rpcUrl?: string;
  privateKey?: `0x${string}`;
  bountyEth?: string;
}): Promise<{ accountAddress: Address; mintTxHash: string; depositTxHash: string }> {
  const rpcUrl = params.rpcUrl ?? process.env.SEPOLIA_RPC_URL;
  const rawPk = params.privateKey ?? process.env.DEPLOYER_PRIVATE_KEY;
  if (!rpcUrl) throw new Error("SEPOLIA_RPC_URL not set");
  if (!rawPk) throw new Error("DEPLOYER_PRIVATE_KEY not set");
  const pk = (rawPk.startsWith("0x") ? rawPk : `0x${rawPk}`) as `0x${string}`;

  const account = privateKeyToAccount(pk);
  const publicClient = createPublicClient({ chain: sepolia, transport: http(rpcUrl) });
  const walletClient = createWalletClient({ account, chain: sepolia, transport: http(rpcUrl) });

  const factoryAddress = await getOfficialBasicFactoryAddress();
  const factory = new BasicFactory(publicClient as never, walletClient as never, factoryAddress, sepolia);

  const minted = await factory.cloneBlox(
    {
      initialOwner: account.address,
      broadcaster: account.address,
      recovery: account.address,
      timeLockPeriodSec: 86_400n,
    },
    { from: account.address }
  );

  const mintReceipt = await minted.wait();
  const accountAddress = factory.cloneAddressFromReceipt(mintReceipt);
  if (!accountAddress) {
    throw new Error("Failed to extract BasicAccount address from mint receipt");
  }

  const depositHash = await walletClient.sendTransaction({
    to: accountAddress,
    value: parseEther(params.bountyEth ?? "0.001"),
  });
  await publicClient.waitForTransactionReceipt({ hash: depositHash });

  return {
    accountAddress,
    mintTxHash: mintReceipt.transactionHash,
    depositTxHash: depositHash,
  };
}
