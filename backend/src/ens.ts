import { createPublicClient, createWalletClient, http, parseAbi, toHex, type Address } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { normalize, packetToBytes } from "viem/ens";

const PERMISSIONED_RESOLVER_ABI = parseAbi([
  "function setText(bytes name, string key, string value) external",
]);

export function getSepoliaPublicClient(rpcUrl = process.env.SEPOLIA_RPC_URL) {
  if (!rpcUrl) throw new Error("SEPOLIA_RPC_URL not set");
  return createPublicClient({ chain: sepolia, transport: http(rpcUrl) });
}

export async function resolveAgentEns(
  ensName: string,
  rpcUrl = process.env.SEPOLIA_RPC_URL
): Promise<{ address: Address | null; capabilities: string | null; score: string | null }> {
  const client = getSepoliaPublicClient(rpcUrl);
  const name = normalize(ensName);
  const [address, capabilities, score] = await Promise.all([
    client.getEnsAddress({ name }),
    client.getEnsText({ name, key: "capabilities" }),
    client.getEnsText({ name, key: "score" }),
  ]);
  return { address, capabilities, score };
}

export async function updateAgentTextRecord(params: {
  ensName: string;
  key: string;
  value: string;
  rpcUrl?: string;
  privateKey?: `0x${string}`;
}): Promise<`0x${string}`> {
  const rpcUrl = params.rpcUrl ?? process.env.SEPOLIA_RPC_URL;
  const pk = params.privateKey ?? (process.env.DEPLOYER_PRIVATE_KEY as `0x${string}` | undefined);
  if (!rpcUrl) throw new Error("SEPOLIA_RPC_URL not set");
  if (!pk) throw new Error("DEPLOYER_PRIVATE_KEY not set");

  const publicClient = createPublicClient({ chain: sepolia, transport: http(rpcUrl) });
  const account = privateKeyToAccount(pk);
  const walletClient = createWalletClient({ account, chain: sepolia, transport: http(rpcUrl) });

  const normalizedName = normalize(params.ensName);
  const resolverAddress = await publicClient.getEnsResolver({ name: normalizedName });
  if (!resolverAddress) {
    throw new Error(`No resolver found for ${params.ensName}`);
  }

  const dnsEncodedName = toHex(packetToBytes(normalizedName));
  const { request } = await publicClient.simulateContract({
    address: resolverAddress,
    abi: PERMISSIONED_RESOLVER_ABI,
    functionName: "setText",
    args: [dnsEncodedName, params.key, params.value],
    account,
  });

  const hash = await walletClient.writeContract(request);
  await publicClient.waitForTransactionReceipt({ hash });
  return hash;
}
