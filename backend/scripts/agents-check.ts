import { existsSync } from "node:fs";
import { getAgentConfig } from "../src/agentConfig.js";

if (existsSync("../.env")) {
  process.loadEnvFile("../.env");
}

const prompt = "write a 5-line Solidity counter";

async function main() {
  const checks = getAgentConfig();
  console.log("agent id | provider | model | env var found | latency | PASS/FAIL | output/error (80 chars)");
  for (const c of checks) {
    const envFound = Boolean(process.env[c.envVar]) ? "yes" : "no";
    const start = Date.now();
    const res = await c.create().generate(prompt);
    const latency = `${Date.now() - start}ms`;
    const status = res.ok && res.solidity ? "PASS" : "FAIL";
    const snippet = (res.ok && res.solidity ? res.solidity : (res.error ?? "unknown"))
      .replace(/\s+/g, " ")
      .slice(0, 80);
    console.log(`${c.id} | ${c.provider} | ${c.model} | ${envFound} | ${latency} | ${status} | ${snippet}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
