import {
  GroqAdapter,
  FreeModelAdapter,
  CloudflareWorkerAdapter,
  type AgentAdapter,
} from "./agents.js";

export interface AgentConfigEntry {
  id: string;
  provider: "groq" | "gemini" | "cloudflare";
  model: string;
  envVar: string;
  create: () => AgentAdapter;
}

export function getAgentConfig(): AgentConfigEntry[] {
  const slot5: AgentConfigEntry =
    process.env.CLOUDFLARE_ACCOUNT_ID && process.env.CLOUDFLARE_WORKER_API_KEY
      ? {
          id: "cf-qwen-32b",
          provider: "cloudflare",
          model: "@cf/qwen/qwen2.5-coder-32b-instruct",
          envVar: "CLOUDFLARE_WORKER_API_KEY",
          create: () => new CloudflareWorkerAdapter("cf-qwen-32b", "@cf/qwen/qwen2.5-coder-32b-instruct"),
        }
      : {
          id: "groq-oss-20b",
          provider: "groq",
          model: "openai/gpt-oss-20b",
          envVar: "GROQ_API_KEY",
          create: () => new GroqAdapter("groq-oss-20b", "openai/gpt-oss-20b"),
        };

  return [
    {
      id: "groq-oss-120b",
      provider: "groq",
      model: "openai/gpt-oss-120b",
      envVar: "GROQ_API_KEY",
      create: () => new GroqAdapter("groq-oss-120b", "openai/gpt-oss-120b"),
    },
    {
      id: "groq-qwen-27b",
      provider: "groq",
      model: "qwen/qwen3.8-27b",
      envVar: "GROQ_API_KEY",
      create: () => new GroqAdapter("groq-qwen-27b", "qwen/qwen3.8-27b"),
    },
    {
      id: "gemini-3-flash",
      provider: "gemini",
      model: "gemini-3-flash-preview",
      envVar: "GEMINI_API_KEY",
      create: () => new FreeModelAdapter("gemini-3-flash", "gemini-3-flash-preview"),
    },
    {
      id: "gemini-flash-latest",
      provider: "gemini",
      model: "gemini-flash-latest",
      envVar: "GEMINI_API_KEY",
      create: () => new FreeModelAdapter("gemini-flash-latest", "gemini-flash-latest"),
    },
    slot5,
  ];
}

export const AGENT_CONFIG: AgentConfigEntry[] = getAgentConfig();

export function createConfiguredAgents(): AgentAdapter[] {
  return getAgentConfig().map((c) => c.create());
}
