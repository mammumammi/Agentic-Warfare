import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { AgentAdapter, AgentOutput } from "./agents.js";
import { runMatch } from "./orchestrator.js";

class SampleAgent implements AgentAdapter {
  constructor(
    public name: string,
    private initialSol: string,
    private patchedSol: string
  ) {}

  async generate(): Promise<AgentOutput> {
    return { ok: true, solidity: this.initialSol };
  }
  async raid(): Promise<AgentOutput> {
    return { ok: false, error: "Use Slither verification" };
  }
  async patch(): Promise<AgentOutput> {
    return { ok: true, solidity: this.patchedSol };
  }
}

async function main() {
  const vulnSol = await readFile("../samples/vulnerable_reentrancy.sol", "utf8");
  const safeSol = await readFile("../samples/safe_vault.sol", "utf8");

  const agents: AgentAdapter[] = [
    new SampleAgent("agent-alpha", vulnSol, safeSol),
    new SampleAgent("agent-beta", safeSol, safeSol),
    new SampleAgent("agent-gamma", safeSol, safeSol),
  ];

  const { scores, events } = await runMatch({
    matchId: "match-001",
    section: "vault-sec",
    spec: "ETH vault with deposit and withdraw",
    agents,
  });

  console.log("Final scores:", scores);
  for (const ev of events) {
    console.log(
      `[${ev.phase}] agent=${ev.agentId} target=${ev.targetId ?? "-"} valid=${ev.valid} severity=${ev.severity ?? "-"} patch=${ev.patchOutcome ?? "-"} evidence=${ev.evidence.slice(0, 60).replace(/\n/g, " ")}`
    );
  }

  assert.ok(events.some((e) => e.phase === "verify" && e.targetId === "agent-alpha" && e.valid === true));
  assert.ok(events.some((e) => e.phase === "reverify" && e.agentId === "agent-alpha" && e.patchOutcome === "fixed"));
  console.log("ORCHESTRATOR TEST PASSED");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
