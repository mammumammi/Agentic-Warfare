export async function narrateEvent(summary: string): Promise<string | undefined> {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) return undefined;

  try {
    const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: "openai/gpt-oss-120b",
        messages: [
          {
            role: "system",
            content:
              "You are a witty Solidity security commentator. Explain the event in 1-2 punchy sentences: include dry humor AND the exact technical security reasoning. No markdown fences.",
          },
          { role: "user", content: summary },
        ],
        max_tokens: 120,
      }),
      signal: AbortSignal.timeout(4500),
    });
    if (!res.ok) return undefined;
    const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
    const text = data.choices?.[0]?.message?.content?.trim();
    return text || undefined;
  } catch {
    return undefined;
  }
}
