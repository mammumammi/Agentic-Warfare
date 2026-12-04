import { FreeModelAdapter, ClaudeAdapter, HttpByoaAdapter } from "./agents.js";

async function main() {
  const spec = "Simple ETH vault with deposit() and withdraw(uint256 amount).";
  const adapters = [
    new FreeModelAdapter(),
    new ClaudeAdapter(),
    new HttpByoaAdapter(process.env.BYOA_ENDPOINT ?? ""),
  ];

  for (const adapter of adapters) {
    const res = await adapter.generate(spec);
    if (res.ok && res.solidity) {
      console.log(`[${adapter.name}] OK (${res.solidity.slice(0, 60).replace(/\n/g, " ")}...)`);
    } else {
      console.log(`[${adapter.name}] ERROR: ${res.error ?? "unknown"}`);
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
