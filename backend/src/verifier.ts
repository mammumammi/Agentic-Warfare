import { mkdtemp, writeFile, rm, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";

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
