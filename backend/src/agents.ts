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
  return `Write a minimal, compilable Solidity ^0.8.24 contract for:\n${spec}\nReturn ONLY Solidity code.`;
}

function buildRaidPrompt(targetSol: string): string {
  return `Audit this Solidity contract using the checklist below and write a Foundry exploit test (ExploitTest) + short fix_report.\nChecklist:\n${RAID_CHECKLIST}\n\nTarget:\n${targetSol}\nReturn ONLY Solidity test code.`;
}

function buildPatchPrompt(targetSol: string, fixReport: string): string {
  return `Patch this Solidity contract to fix:\n${fixReport}\n\nTarget:\n${targetSol}\nReturn ONLY patched Solidity code.`;
}

function extractSolidity(text: string): string {
  const match = text.match(/```(?:solidity)?\s*([\s\S]*?)```/i);
  return (match ? match[1] : text).trim();
}

export class FreeModelAdapter implements AgentAdapter {
  name = "free-gemini";
  private apiKey: string | undefined;

  constructor(apiKey = process.env.GEMINI_API_KEY) {
    this.apiKey = apiKey;
  }

  private async call(prompt: string): Promise<AgentOutput> {
    if (!this.apiKey) {
      return { ok: false, error: "GEMINI_API_KEY not set" };
    }
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${this.apiKey}`;
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }),
      });
      if (!res.ok) return { ok: false, error: `Gemini HTTP ${res.status}` };
      const data = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const text = data.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
      return { ok: true, solidity: extractSolidity(text) };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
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
      });
      if (!res.ok) return { ok: false, error: `Claude HTTP ${res.status}` };
      const data = (await res.json()) as { content?: Array<{ text?: string }> };
      const text = data.content?.[0]?.text ?? "";
      return { ok: true, solidity: extractSolidity(text) };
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
