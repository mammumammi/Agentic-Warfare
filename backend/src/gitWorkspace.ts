import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdir, writeFile, rm, access } from "node:fs/promises";
import { join, dirname, resolve } from "node:path";
import { tmpdir } from "node:os";
import { planSectionSpec } from "../config/rules.js";

const execFileAsync = promisify(execFile);

export const WORKSPACES_ROOT = resolve(process.cwd(), "workspaces");

function safeGitEnv(): NodeJS.ProcessEnv {
  const home = process.env.HOME ?? "";
  return {
    PATH: [
      `${home}/.foundry/bin`,
      `${home}/.local/bin`,
      "/opt/homebrew/bin",
      "/usr/local/bin",
      "/usr/bin",
      "/bin",
    ].join(":"),
    HOME: home,
    GIT_TERMINAL_PROMPT: "0",
  };
}

export async function git(repoDir: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync("git", args, {
    cwd: repoDir,
    env: safeGitEnv(),
    maxBuffer: 4 * 1024 * 1024,
  });
  return stdout.trim();
}

export async function initRoundRepo(params: {
  roundId: string;
  sections: Array<{ id: string; spec: string }>;
}): Promise<string> {
  const repoDir = join(WORKSPACES_ROOT, params.roundId);
  await rm(repoDir, { recursive: true, force: true });
  await mkdir(repoDir, { recursive: true });

  await git(repoDir, ["init", "-b", "main"]);
  await git(repoDir, ["config", "user.name", "Agentic Warfare"]);
  await git(repoDir, ["config", "user.email", "arena@agentic.local"]);

  await writeFile(
    join(repoDir, ".gitignore"),
    `out/\ncache/\nlib/\n`,
    "utf8"
  );
  await writeFile(
    join(repoDir, "foundry.toml"),
    `[profile.default]\nsrc = "src"\nout = "out"\nlibs = ["lib"]\nevm_version = "cancun"\nsolc_version = "0.8.24"\n`,
    "utf8"
  );

  await mkdir(join(repoDir, "interfaces"), { recursive: true });
  await mkdir(join(repoDir, "test", "common"), { recursive: true });
  await writeFile(join(repoDir, "test", "common", ".gitkeep"), "", "utf8");
  await mkdir(join(repoDir, "src"), { recursive: true });
  await writeFile(join(repoDir, "src", ".gitkeep"), "", "utf8");

  for (let i = 0; i < params.sections.length; i++) {
    const k = i + 1;
    const sec = params.sections[i];
    const planned = planSectionSpec(`section${k}`, sec.spec);
    await mkdir(join(repoDir, `src/section${k}`), { recursive: true });
    await writeFile(join(repoDir, `src/section${k}/.gitkeep`), "", "utf8");
    await mkdir(join(repoDir, `test/section${k}/raids`), { recursive: true });
    await writeFile(join(repoDir, `test/section${k}/.gitkeep`), "", "utf8");
    await writeFile(join(repoDir, planned.interfacePath), planned.interfaceSol, "utf8");
  }

  await git(repoDir, ["add", "-A"]);
  await git(repoDir, ["commit", "-m", "init round workspace"]);
  return repoDir;
}

export async function commitAgentCode(params: {
  repoDir: string;
  sectionNum: number;
  agentId: string;
  solCode: string;
}): Promise<{ branch: string; commitHash: string; targetRelPath: string }> {
  const { repoDir, sectionNum, agentId, solCode } = params;
  const branch = `agent/${agentId}/s${sectionNum}`;
  const targetRelPath = `src/section${sectionNum}/Implementation.sol`;

  await git(repoDir, ["checkout", "-B", branch, "main"]);
  await mkdir(dirname(join(repoDir, targetRelPath)), { recursive: true });
  await writeFile(join(repoDir, targetRelPath), solCode, "utf8");
  await git(repoDir, ["add", targetRelPath]);
  await git(repoDir, [
    "commit",
    "--allow-empty",
    "--author",
    `${agentId} <${agentId}@agentic.local>`,
    "-m",
    `feat(s${sectionNum}): ${agentId} implementation`,
  ]);
  const commitHash = await git(repoDir, ["rev-parse", "HEAD"]);
  await git(repoDir, ["checkout", "main"]);
  return { branch, commitHash, targetRelPath };
}

export async function commitRaidBranch(params: {
  repoDir: string;
  sectionNum: number;
  attackerId: string;
  targetId: string;
  raidId: string;
  raidTestSol?: string;
}): Promise<{ branch: string; commitHash: string; raidTestRelPath: string }> {
  const { repoDir, sectionNum, attackerId, targetId, raidId, raidTestSol } = params;
  const branch = `raid/${attackerId}-to-${targetId}-s${sectionNum}`;
  const raidTestRelPath = `test/section${sectionNum}/raids/${raidId}.t.sol`;

  await git(repoDir, ["checkout", "-B", branch, "main"]);
  if (raidTestSol) {
    await mkdir(dirname(join(repoDir, raidTestRelPath)), { recursive: true });
    await writeFile(join(repoDir, raidTestRelPath), raidTestSol, "utf8");
    await git(repoDir, ["add", raidTestRelPath]);
  }
  await git(repoDir, [
    "commit",
    "--allow-empty",
    "--author",
    `${attackerId} <${attackerId}@agentic.local>`,
    "-m",
    `raid(s${sectionNum}): ${attackerId} -> ${targetId} (${raidId})`,
  ]);
  const commitHash = await git(repoDir, ["rev-parse", "HEAD"]);
  await git(repoDir, ["checkout", "main"]);
  return { branch, commitHash, raidTestRelPath };
}

export async function commitFixReport(params: {
  repoDir: string;
  raidBranch: string;
  raidId: string;
  attackerId: string;
  fixReport: string;
}): Promise<string> {
  const { repoDir, raidBranch, raidId, attackerId, fixReport } = params;
  const relPath = `docs/fix-reports/${raidId}.md`;
  await git(repoDir, ["checkout", raidBranch]);
  await mkdir(dirname(join(repoDir, relPath)), { recursive: true });
  await writeFile(join(repoDir, relPath), fixReport, "utf8");
  await git(repoDir, ["add", relPath]);
  await git(repoDir, [
    "commit",
    "--allow-empty",
    "--author",
    `${attackerId} <${attackerId}@agentic.local>`,
    "-m",
    `docs: fix report ${raidId}`,
  ]);
  const commitHash = await git(repoDir, ["rev-parse", "HEAD"]);
  await git(repoDir, ["checkout", "main"]);
  return commitHash;
}

export async function commitAgentPatch(params: {
  repoDir: string;
  sectionNum: number;
  agentId: string;
  patchedSol: string;
}): Promise<{ branch: string; commitHash: string; diffSummary: string }> {
  const { repoDir, sectionNum, agentId, patchedSol } = params;
  const branch = `agent/${agentId}/s${sectionNum}`;
  const targetRelPath = `src/section${sectionNum}/Implementation.sol`;

  await git(repoDir, ["checkout", branch]);
  await writeFile(join(repoDir, targetRelPath), patchedSol, "utf8");
  await git(repoDir, ["add", targetRelPath]);
  const diffStat = await git(repoDir, ["diff", "--cached", "--shortstat"]).catch(() => "");
  await git(repoDir, [
    "commit",
    "--allow-empty",
    "--author",
    `${agentId} <${agentId}@agentic.local>`,
    "-m",
    `fix(s${sectionNum}): ${agentId} patch`,
  ]);
  const commitHash = await git(repoDir, ["rev-parse", "HEAD"]);
  await git(repoDir, ["checkout", "main"]);
  return {
    branch,
    commitHash,
    diffSummary: diffStat || "no changes",
  };
}

export interface IntegrationResult {
  build: "pass" | "fail";
  tests: { passed: number; failed: number };
  selectedAgents: Record<string, string>;
  fallbacks: string[];
  commitHash: string;
  output: string;
}

async function runForgeInDir(cwd: string, args: string[]): Promise<{ ok: boolean; output: string }> {
  try {
    const { stdout, stderr } = await execFileAsync("forge", args, {
      cwd,
      env: safeGitEnv(),
      timeout: 25_000,
      maxBuffer: 4 * 1024 * 1024,
    });
    return { ok: true, output: `${stdout}\n${stderr}`.trim() };
  } catch (err: unknown) {
    const e = err as { stdout?: string; stderr?: string; message?: string };
    return { ok: false, output: `${e.stdout ?? ""}\n${e.stderr ?? ""}\n${e.message ?? ""}`.trim() };
  }
}

export async function integrateTopAgents(params: {
  repoDir: string;
  rankedBySection: Array<{ sectionNum: number; rankedAgentIds: string[] }>;
}): Promise<IntegrationResult> {
  const { repoDir, rankedBySection } = params;
  await git(repoDir, ["checkout", "-B", "integrated", "main"]);

  const selectedAgents: Record<string, string> = {};
  const fallbacks: string[] = [];

  for (const sec of rankedBySection) {
    let picked: string | null = null;
    for (let i = 0; i < sec.rankedAgentIds.length; i++) {
      const agentId = sec.rankedAgentIds[i];
      const agentBranch = `agent/${agentId}/s${sec.sectionNum}`;
      const secDir = `src/section${sec.sectionNum}`;

      await git(repoDir, ["checkout", agentBranch, "--", secDir]);
      const buildCheck = await runForgeInDir(repoDir, ["build", "--offline"]);
      if (buildCheck.ok) {
        picked = agentId;
        if (i > 0) {
          fallbacks.push(`section${sec.sectionNum}: top agent ${sec.rankedAgentIds[0]} failed build, fell back to ${agentId}`);
        }
        break;
      } else {
        // Revert section dir before trying next agent
        await git(repoDir, ["checkout", "main", "--", secDir]);
      }
    }
    if (picked) {
      selectedAgents[`section${sec.sectionNum}`] = picked;
    }
  }

  await git(repoDir, ["add", "-A"]);
  await git(repoDir, ["commit", "--allow-empty", "-m", "chore: integrate top-ranked section builds"]);
  const commitHash = await git(repoDir, ["rev-parse", "HEAD"]);

  const buildRes = await runForgeInDir(repoDir, ["build", "--offline"]);
  const testRes = buildRes.ok
    ? await runForgeInDir(repoDir, ["test", "--offline", "--no-match-path", "lib/**"])
    : { ok: false, output: buildRes.output };

  const passedMatch = testRes.output.match(/(\d+)\s+passed/);
  const failedMatch = testRes.output.match(/(\d+)\s+failed/);
  const passed = passedMatch ? Number(passedMatch[1]) : 0;
  const failed = failedMatch ? Number(failedMatch[1]) : 0;

  await git(repoDir, ["checkout", "main"]);

  return {
    build: buildRes.ok ? "pass" : "fail",
    tests: { passed, failed },
    selectedAgents,
    fallbacks,
    commitHash,
    output: testRes.output.slice(0, 800),
  };
}

export async function getRepoSummary(repoDir: string) {
  await access(repoDir);
  const branchesRaw = await git(repoDir, ["branch", "-a"]);
  const commitsRaw = await git(repoDir, ["log", "--all", "--oneline", "-n", "50"]);
  return {
    branches: branchesRaw.split("\n").map((b) => b.trim()).filter(Boolean),
    commits: commitsRaw.split("\n").map((c) => c.trim()).filter(Boolean),
  };
}

export async function exportIntegratedZip(repoDir: string, roundId: string): Promise<string> {
  const outZip = join(tmpdir(), `agentic-warfare-${roundId}.zip`);
  await git(repoDir, ["archive", "--format=zip", "-o", outZip, "integrated", "--", ".", ":!lib"]);
  return outZip;
}
