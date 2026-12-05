import { readFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import assert from "node:assert/strict";
import { AgentAdapter, AgentOutput } from "./agents.js";
import { runMatch, matchBus, type StreamEvent } from "./orchestrator.js";
import { git, exportIntegratedZip } from "./gitWorkspace.js";

const execFileAsync = promisify(execFile);

class TwoSecAgent implements AgentAdapter {
  constructor(
    public name: string,
    private initialSol: string,
    private patchedSol: string
  ) {}
  async generate(): Promise<AgentOutput> { return { ok: true, solidity: this.initialSol }; }
  async raid(): Promise<AgentOutput> { return { ok: false, error: "Use Slither" }; }
  async patch(): Promise<AgentOutput> { return { ok: true, solidity: this.patchedSol }; }
}

async function main() {
  const vulnSol = await readFile("../samples/vulnerable_reentrancy.sol", "utf8");
  const safeSol = await readFile("../samples/safe_vault.sol", "utf8");

  const agents: AgentAdapter[] = [
    new TwoSecAgent("a1", vulnSol, safeSol),
    new TwoSecAgent("a2", safeSol, safeSol),
    new TwoSecAgent("a3", safeSol, safeSol),
  ];

  const matchId = `round-git-${Date.now()}`;
  const streamed: StreamEvent[] = [];
  matchBus.on(matchId, (ev: StreamEvent) => streamed.push(ev));

  const res = await runMatch({
    matchId,
    section: "s1",
    spec: "Vault",
    sections: [
      { id: "s1", spec: "ETH Vault deposit and withdraw" },
      { id: "s2", spec: "Secondary Escrow vault" },
    ],
    agents,
  });

  const branches = await git(res.repoDir, ["branch", "-a"]);
  console.log("=== git branch -a ===");
  console.log(branches);

  const validRaid = streamed.find((e) => e.type === "raid_result" && e.valid);
  assert.ok(validRaid, "Expected at least one valid raid_result");
  console.log("=== raid_result payload ===");
  console.log(JSON.stringify(validRaid, null, 2));

  const intEv = streamed.find((e) => e.type === "integration_result");
  assert.ok(intEv, "Expected integration_result event");
  console.log("=== integration_result ===");
  console.log(JSON.stringify(intEv));

  assert.equal(res.integration.build, "pass", "Expected integrated build to pass");

  // Export zip, extract to clean checkout, and run forge build
  const zipPath = await exportIntegratedZip(res.repoDir, matchId);
  const cleanDir = await mkdtemp(join(tmpdir(), "aw-clean-"));
  try {
    await execFileAsync("unzip", ["-q", zipPath, "-d", cleanDir]);
    const { stdout } = await execFileAsync("forge", ["build", "--offline"], {
      cwd: cleanDir,
      env: {
        PATH: `${process.env.HOME ?? ""}/.foundry/bin:/opt/homebrew/bin:/usr/bin:/bin`,
        HOME: process.env.HOME ?? "",
      },
    });
    console.log("=== clean checkout forge build ===");
    console.log(stdout.trim() || "Compiler run successful!");
  } finally {
    await rm(cleanDir, { recursive: true, force: true });
    await rm(zipPath, { force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
