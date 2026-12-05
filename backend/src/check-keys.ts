import { existsSync } from "node:fs";

if (existsSync("../.env")) {
  process.loadEnvFile("../.env");
}

async function pingGemini() {
  const key = process.env.GEMINI_API_KEY;
  if (!key) return "NOT_SET";
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.7-flash:generateContent?key=${key}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ text: "Reply with OK" }] }],
        generationConfig: { maxOutputTokens: 5 },
      }),
    }
  );
  return res.ok ? `OK (${res.status})` : `HTTP ${res.status}`;
}

async function pingGroq() {
  const key = process.env.GROQ_API_KEY;
  if (!key) return "NOT_SET";
  const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${key}`,
    },
    body: JSON.stringify({
      model: "openai/gpt-oss-120b",
      messages: [{ role: "user", content: "Reply with OK" }],
      max_tokens: 5,
    }),
  });
  return res.ok ? `OK (${res.status})` : `HTTP ${res.status}`;
}

async function pingCloudflare() {
  const key = process.env.CLOUDFLARE_WORKER_API_KEY;
  if (!key) return "NOT_SET";
  const workerUrl = process.env.CLOUDFLARE_WORKER_URL;
  if (!workerUrl) return "KEY_SET (CLOUDFLARE_WORKER_URL not set)";
  const res = await fetch(workerUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${key}`,
    },
    body: JSON.stringify({ prompt: "Reply with OK", max_tokens: 5 }),
  });
  return res.ok ? `OK (${res.status})` : `HTTP ${res.status}`;
}

async function main() {
  console.log("GEMINI_API_KEY:", await pingGemini());
  console.log("GROQ_API_KEY (gpt-oss-120b):", await pingGroq());
  console.log("CLOUDFLARE_WORKER_API_KEY:", await pingCloudflare());
}

main().catch((err) => {
  console.error("Check failed:", err instanceof Error ? err.message : String(err));
  process.exit(1);
});
