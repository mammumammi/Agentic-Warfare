export interface AgentOutput {
  ok: boolean;
  solidity?: string;
  fixReport?: string;
  error?: string;
}

export interface AgentAdapter {
  name: string;
  generate(spec: string): Promise<AgentOutput>;
  raid(targetSol: string): Promise<AgentOutput>;
  patch(targetSol: string, fixReport: string): Promise<AgentOutput>;
}

// Short checklist drawn from QuillShield skills
export const RAID_CHECKLIST = [
  "1. Reentrancy: checks-effects-interactions, external calls before state updates, cross-function reentrancy.",
  "2. Access Control: missing onlyOwner/role checks, unprotected initializers, tx.origin.",
  "3. Oracle: stale/unvalidated prices, single-block spot price manipulation, missing decimals check.",
  "4. Arithmetic: unchecked blocks, precision loss/rounding before division, unsafe casts.",
  "5. Upgradeability: uninitialized implementation, storage collision, selfdestruct/delegatecall.",
].join("\n");

function buildGeneratePrompt(spec: string): string {
  return `Write a minimal, self-contained, compilable Solidity ^0.8.24 contract with NO external imports (no @openzeppelin) for:\n${spec}\nReturn ONLY Solidity code.`;
}

function buildRaidPrompt(targetSol: string): string {
  return `Audit this Solidity contract using the checklist below and write a Foundry exploit test (ExploitTest) + short fix_report.\nChecklist:\n${RAID_CHECKLIST}\n\nTarget:\n${targetSol}\nReturn ONLY Solidity test code.`;
}

function buildPatchPrompt(targetSol: string, fixReport: string): string {
  return `Patch this Solidity contract to fix:\n${fixReport}\n\nTarget:\n${targetSol}\nReturn ONLY patched Solidity code.`;
}

function extractSolidity(text: string): string {
  const match = text.match(/```(?:solidity)?\s*([\s\S]*?)```/i);
  return (match ? match[1] : text).replace(/```/g, "").trim();
}

const CALL_TIMEOUT_MS = 60_000;

async function withRetry(fn: () => Promise<AgentOutput>): Promise<AgentOutput> {
  const first = await fn();
  if (first.ok) return first;
  return fn();
}

function validateSolidity(raw: string): AgentOutput {
  const sol = extractSolidity(raw);
  if (!sol || (!sol.includes("pragma solidity") && !sol.includes("contract "))) {
    return { ok: false, error: "Non-Solidity output (missing pragma/contract)" };
  }
  return { ok: true, solidity: sol };
}

export class FreeModelAdapter implements AgentAdapter {
  name: string;
  private model: string;
  private apiKey: string | undefined;

  constructor(
    name = "free-gemini",
    model = "gemini-3-flash-preview",
    apiKey = process.env.GEMINI_API_KEY
  ) {
    this.name = name;
    this.model = model;
    this.apiKey = apiKey;
  }

  private call(prompt: string): Promise<AgentOutput> {
    if (!this.apiKey) {
      return Promise.resolve({ ok: false, error: "GEMINI_API_KEY not set" });
    }
    return withRetry(async () => {
      try {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${this.model}:generateContent?key=${this.apiKey}`;
        const res = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }),
          signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
        });
        if (!res.ok) return { ok: false, error: `Gemini HTTP ${res.status}` };
        const data = (await res.json()) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        };
        const text = data.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
        return validateSolidity(text);
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e) };
      }
    });
  }

  generate(spec: string) { return this.call(buildGeneratePrompt(spec)); }
  raid(targetSol: string) { return this.call(buildRaidPrompt(targetSol)); }
  patch(targetSol: string, fixReport: string) { return this.call(buildPatchPrompt(targetSol, fixReport)); }
}

export class ClaudeAdapter implements AgentAdapter {
  name = "claude";
  private apiKey: string | undefined;

  constructor(apiKey = process.env.ANTHROPIC_API_KEY) {
    this.apiKey = apiKey;
  }

  private async call(prompt: string): Promise<AgentOutput> {
    if (!this.apiKey) {
      return { ok: false, error: "ANTHROPIC_API_KEY not set" };
    }
    try {
      const res = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": this.apiKey,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({
          model: "claude-3-5-sonnet-latest",
          max_tokens: 1024,
          messages: [{ role: "user", content: prompt }],
        }),
        signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
      });
      if (!res.ok) return { ok: false, error: `Claude HTTP ${res.status}` };
      const data = (await res.json()) as { content?: Array<{ text?: string }> };
      const text = data.content?.[0]?.text ?? "";
      return validateSolidity(text);
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }

  generate(spec: string) { return this.call(buildGeneratePrompt(spec)); }
  raid(targetSol: string) { return this.call(buildRaidPrompt(targetSol)); }
  patch(targetSol: string, fixReport: string) { return this.call(buildPatchPrompt(targetSol, fixReport)); }
}

export class HttpByoaAdapter implements AgentAdapter {
  name: string;
  private endpoint: string;

  constructor(endpoint: string, name = "http-byoa") {
    this.endpoint = endpoint;
    this.name = name;
  }

  private async call(action: "generate" | "raid" | "patch", payload: Record<string, string>): Promise<AgentOutput> {
    if (!this.endpoint) {
      return { ok: false, error: "HTTP BYOA endpoint not configured" };
    }
    try {
      const res = await fetch(this.endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, ...payload }),
        signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
      });
      if (!res.ok) return { ok: false, error: `BYOA HTTP ${res.status}` };
      const data = (await res.json()) as { solidity?: string; fixReport?: string; error?: string };
      if (data.error) return { ok: false, error: data.error };
      return { ok: true, solidity: data.solidity, fixReport: data.fixReport };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }

  generate(spec: string) { return this.call("generate", { spec }); }
  raid(targetSol: string) { return this.call("raid", { targetSol, checklist: RAID_CHECKLIST }); }
  patch(targetSol: string, fixReport: string) { return this.call("patch", { targetSol, fixReport }); }
}

export class GroqAdapter implements AgentAdapter {
  name: string;
  private apiKey: string | undefined;
  private model: string;

  constructor(name = "groq-oss-120b", model = "openai/gpt-oss-120b", apiKey = process.env.GROQ_API_KEY) {
    this.name = name;
    this.model = model;
    this.apiKey = apiKey;
  }

  private call(prompt: string): Promise<AgentOutput> {
    if (!this.apiKey) {
      return Promise.resolve({ ok: false, error: "GROQ_API_KEY not set" });
    }
    return withRetry(async () => {
      try {
        const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${this.apiKey}`,
          },
          body: JSON.stringify({
            model: this.model,
            messages: [{ role: "user", content: prompt }],
            max_tokens: 2048,
          }),
          signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
        });
        if (!res.ok) return { ok: false, error: `Groq HTTP ${res.status}` };
        const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
        const text = data.choices?.[0]?.message?.content ?? "";
        return validateSolidity(text);
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e) };
      }
    });
  }

  generate(spec: string) { return this.call(buildGeneratePrompt(spec)); }
  raid(targetSol: string) { return this.call(buildRaidPrompt(targetSol)); }
  patch(targetSol: string, fixReport: string) { return this.call(buildPatchPrompt(targetSol, fixReport)); }
}

export class CloudflareWorkerAdapter implements AgentAdapter {
  name: string;
  private model: string;
  private apiKey: string | undefined;
  private accountId: string | undefined;

  constructor(
    name = "cf-qwen-32b",
    model = "@cf/qwen/qwen2.5-coder-32b-instruct",
    apiKey = process.env.CLOUDFLARE_WORKER_API_KEY,
    accountId = process.env.CLOUDFLARE_ACCOUNT_ID
  ) {
    this.name = name;
    this.model = model;
    this.apiKey = apiKey;
    this.accountId = accountId;
  }

  private call(prompt: string): Promise<AgentOutput> {
    if (!this.apiKey) return Promise.resolve({ ok: false, error: "CLOUDFLARE_WORKER_API_KEY not set" });
    if (!this.accountId) return Promise.resolve({ ok: false, error: "CLOUDFLARE_ACCOUNT_ID not set" });
    return withRetry(async () => {
      try {
        const url = `https://api.cloudflare.com/client/v4/accounts/${this.accountId}/ai/run/${this.model}`;
        const res = await fetch(url, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${this.apiKey}`,
          },
          body: JSON.stringify({
            messages: [{ role: "user", content: prompt }],
            max_tokens: 2048,
          }),
          signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
        });
        if (!res.ok) return { ok: false, error: `Cloudflare HTTP ${res.status}` };
        const data = (await res.json()) as {
          result?: { response?: string; choices?: Array<{ message?: { content?: string } }> };
        };
        const text = data.result?.response ?? data.result?.choices?.[0]?.message?.content ?? "";
        return validateSolidity(text);
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e) };
      }
    });
  }

  generate(spec: string) { return this.call(buildGeneratePrompt(spec)); }
  raid(targetSol: string) { return this.call(buildRaidPrompt(targetSol)); }
  patch(targetSol: string, fixReport: string) { return this.call(buildPatchPrompt(targetSol, fixReport)); }
}
