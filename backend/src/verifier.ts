import { mkdtemp, writeFile, rm, mkdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export type VerifyMode = "foundry" | "slither";
export type Severity = "high" | "medium" | "low" | "none";

export interface VerifyInput {
  mode: VerifyMode;
  targetSol: string;
  targetFilename?: string;
  attackerTestSol?: string;
  timeoutMs?: number;
}

export interface VerifyResult {
  valid: boolean;
  kind: VerifyMode;
  evidence: string;
  severity: Severity;
}

const DEFAULT_TIMEOUT_MS = 15_000;

function safeEnv(): NodeJS.ProcessEnv {
  const home = process.env.HOME ?? "";
  return {
    PATH: [
      `${home}/.foundry/bin`,
      `${home}/.local/bin`,
      `${home}/.solc-select/artifacts/solc-0.8.24`,
      "/opt/homebrew/bin",
      "/usr/local/bin",
      "/usr/bin",
      "/bin",
    ].join(":"),
    HOME: home,
  };
}

function runSandboxed(
  cmd: string,
  args: string[],
  cwd: string,
  timeoutMs: number
): Promise<{ code: number | null; stdout: string; stderr: string; timedOut: boolean }> {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, {
      cwd,
      env: safeEnv(),
      stdio: ["ignore", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeoutMs);

    child.stdout.on("data", (d: Buffer) => {
      stdout += d.toString();
    });
    child.stderr.on("data", (d: Buffer) => {
      stderr += d.toString();
    });

    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr, timedOut });
    });

    child.on("error", (err) => {
      clearTimeout(timer);
      resolve({ code: 1, stdout, stderr: err.message, timedOut });
    });
  });
}

export async function verifyTarget(input: VerifyInput): Promise<VerifyResult> {
  const timeoutMs = input.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const targetName = input.targetFilename ?? "Target.sol";
  const workDir = await mkdtemp(join(tmpdir(), "aw-verify-"));

  try {
    if (input.mode === "slither") {
      const targetPath = join(workDir, targetName);
      await writeFile(targetPath, input.targetSol, "utf8");

      const solcBin = `${process.env.HOME ?? ""}/.solc-select/artifacts/solc-0.8.24/solc-0.8.24`;
      const res = await runSandboxed(
        "slither",
        [targetPath, "--solc", solcBin, "--json", "-"],
        workDir,
        timeoutMs
      );

      if (res.timedOut) {
        return { valid: false, kind: "slither", evidence: "Slither timed out", severity: "none" };
      }

      try {
        const parsed = JSON.parse(res.stdout) as {
          success?: boolean;
          results?: { detectors?: Array<{ check: string; impact: string; description: string }> };
        };
        const detectors = parsed.results?.detectors ?? [];
        const significant = detectors.filter((d) =>
          ["High", "Medium"].includes(d.impact)
        );
        if (significant.length > 0) {
          const top = significant[0];
          const sev: Severity = top.impact === "High" ? "high" : "medium";
          return {
            valid: true,
            kind: "slither",
            evidence: `${top.check} (${top.impact}): ${top.description.trim()}`,
            severity: sev,
          };
        }
        return {
          valid: false,
          kind: "slither",
          evidence: "No High/Medium Slither findings",
          severity: "none",
        };
      } catch {
        return {
          valid: false,
          kind: "slither",
          evidence: res.stderr.slice(0, 500) || "Slither failed to parse output",
          severity: "none",
        };
      }
    }

    // Foundry mode: valid=true ONLY if attacker test compiles and passes (proving exploit)
    if (!input.attackerTestSol) {
      return { valid: false, kind: "foundry", evidence: "Missing attackerTestSol", severity: "none" };
    }

    await mkdir(join(workDir, "src"), { recursive: true });
    await mkdir(join(workDir, "test"), { recursive: true });
    await writeFile(
      join(workDir, "foundry.toml"),
      `[profile.default]\nsrc = "src"\nout = "out"\nlibs = ["lib"]\nevm_version = "cancun"\nsolc_version = "0.8.24"\n`,
      "utf8"
    );
    await writeFile(join(workDir, "src", targetName), input.targetSol, "utf8");
    await writeFile(join(workDir, "test", "Exploit.t.sol"), input.attackerTestSol, "utf8");

    const res = await runSandboxed(
      "forge",
      ["test", "--offline", "--no-match-path", "lib/**"],
      workDir,
      timeoutMs
    );

    if (res.timedOut) {
      return { valid: false, kind: "foundry", evidence: "Foundry timed out", severity: "none" };
    }

    const combined = `${res.stdout}\n${res.stderr}`;
    const passed = res.code === 0 && /Suite result: ok\./i.test(combined);
    return {
      valid: passed,
      kind: "foundry",
      evidence: combined.slice(0, 800),
      severity: passed ? "high" : "none",
    };
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}

export interface GitRaidVerifyInput {
  repoDir: string;
  targetBranch: string;
  raidBranch: string;
  raidType: "SECURITY" | "LOGIC/SPEC" | "STATIC";
  targetRelPath: string;
  raidTestRelPath?: string;
  timeoutMs?: number;
}

export interface GitRaidVerifyResult extends VerifyResult {
  targetCommit: string;
  raidCommit: string;
}

export async function verifyGitRaid(input: GitRaidVerifyInput): Promise<GitRaidVerifyResult> {
  const timeoutMs = input.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const env = safeEnv();
  const targetCommit = (await execFileAsync("git", ["rev-parse", input.targetBranch], { cwd: input.repoDir, env })).stdout.trim();
  const raidCommit = (await execFileAsync("git", ["rev-parse", input.raidBranch], { cwd: input.repoDir, env })).stdout.trim();

  const worktreeDir = await mkdtemp(join(tmpdir(), "aw-wt-"));
  try {
    await execFileAsync("git", ["worktree", "add", "--detach", worktreeDir, targetCommit], {
      cwd: input.repoDir,
      env,
    });

    if (input.raidType === "STATIC" || !input.raidTestRelPath) {
      const targetPath = join(worktreeDir, input.targetRelPath);
      const targetSol = await readFile(targetPath, "utf8");
      const slitherRes = await verifyTarget({
        mode: "slither",
        targetSol,
        targetFilename: "Implementation.sol",
        timeoutMs,
      });
      return {
        ...slitherRes,
        targetCommit,
        raidCommit,
        evidence: `[target=${targetCommit.slice(0, 7)} raid=${raidCommit.slice(0, 7)}] ${slitherRes.evidence}`,
      };
    }

    // Copy ONLY the raid test file from raidBranch into worktree
    const testContent = (
      await execFileAsync("git", ["show", `${input.raidBranch}:${input.raidTestRelPath}`], {
        cwd: input.repoDir,
        env,
      })
    ).stdout;
    const wtTestPath = join(worktreeDir, input.raidTestRelPath);
    await mkdir(dirname(wtTestPath), { recursive: true });
    await writeFile(wtTestPath, testContent, "utf8");

    const res = await runSandboxed(
      "forge",
      ["test", "--offline", "--match-path", input.raidTestRelPath],
      worktreeDir,
      timeoutMs
    );
    const combined = `${res.stdout}\n${res.stderr}`.slice(0, 600);
    const passed = !res.timedOut && res.code === 0 && /Suite result: ok\./i.test(combined);

    return {
      valid: passed,
      kind: "foundry",
      severity: passed ? "high" : "none",
      targetCommit,
      raidCommit,
      evidence: `[target=${targetCommit.slice(0, 7)} raid=${raidCommit.slice(0, 7)}] ${combined}`,
    };
  } finally {
    await execFileAsync("git", ["worktree", "remove", "--force", worktreeDir], {
      cwd: input.repoDir,
      env,
    }).catch(() => {});
    await rm(worktreeDir, { recursive: true, force: true }).catch(() => {});
  }
}
