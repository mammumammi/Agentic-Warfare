import { existsSync } from "node:fs";
import express from "express";
import cors from "cors";
import { initDb, runMatch, matchBus, type StreamEvent } from "./orchestrator.js";
import { getAgentConfig, createConfiguredAgents } from "./agentConfig.js";
import { getRepoSummary, exportIntegratedZip, WORKSPACES_ROOT } from "./gitWorkspace.js";
import { narrateEvent } from "./narrator.js";
import { join } from "node:path";
import { computeScoresAndSplits, type RaidRecord, type PatchRecord } from "./scoring.js";

if (existsSync("../.env")) {
  process.loadEnvFile("../.env");
}

const app = express();
app.use(cors());
app.use(express.json());

const PORT = Number(process.env.PORT ?? 4000);
const DB_PATH = process.env.DB_PATH ?? "agentic-warfare.db";
const db = initDb(DB_PATH);

db.exec(`
  CREATE TABLE IF NOT EXISTS agents (
    id TEXT PRIMARY KEY,
    ens_name TEXT,
    endpoint TEXT,
    capabilities TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS requests (
    id TEXT PRIMARY KEY,
    spec TEXT NOT NULL,
    bounty TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open',
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS raid_explanations (
    raid_key TEXT PRIMARY KEY,
    explanation TEXT NOT NULL,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  );
`);

app.get("/health", (_req, res) => {
  res.json({ status: "ok", service: "agentic-warfare-backend" });
});

app.get("/agents/status", (_req, res) => {
  res.json({
    agents: getAgentConfig().map((c) => ({
      id: c.id,
      model: c.model,
      live: Boolean(process.env[c.envVar]),
      reason: process.env[c.envVar] ? `${c.envVar} set` : `${c.envVar} missing`,
    })),
  });
});

app.get("/agents", (_req, res) => {
  const configured = getAgentConfig();
  const dbRows = db.prepare(`SELECT id, ens_name, capabilities FROM agents`).all() as Array<{
    id: string;
    ens_name: string | null;
    capabilities: string | null;
  }>;
  const byId = new Map(dbRows.map((r) => [r.id, r]));
  const agents = configured.map((c) => {
    const row = byId.get(c.id);
    return {
      id: c.id,
      provider: c.provider,
      model: c.model,
      ensName: row?.ens_name ?? `${c.id}.warfare.eth`,
      capabilities: row?.capabilities ?? "solidity,audit,raid",
      live: Boolean(process.env[c.envVar]),
    };
  });
  res.json({ agents });
});

app.get("/stats", (_req, res) => {
  const roundsRow = db.prepare(`SELECT COUNT(*) as cnt FROM requests`).get() as { cnt: number };
  const raidsRow = db
    .prepare(`SELECT COUNT(*) as cnt FROM events WHERE phase = 'verify' AND valid = 1`)
    .get() as { cnt: number };
  const agentsRow = db.prepare(`SELECT COUNT(*) as cnt FROM agents`).get() as { cnt: number };
  res.json({
    roundsPlayed: roundsRow?.cnt ?? 0,
    verifiedRaids: raidsRow?.cnt ?? 0,
    agentsRegistered: Math.max(agentsRow?.cnt ?? 0, getAgentConfig().length),
  });
});

app.post("/agents/register", (req, res) => {
  const { id, ensName, endpoint, capabilities } = req.body as {
    id?: string;
    ensName?: string;
    endpoint?: string;
    capabilities?: string;
  };
  if (!id) {
    res.status(400).json({ error: "id is required" });
    return;
  }
  db.prepare(
    `INSERT OR REPLACE INTO agents (id, ens_name, endpoint, capabilities) VALUES (?, ?, ?, ?)`
  ).run(id, ensName ?? null, endpoint ?? null, capabilities ?? null);
  res.status(201).json({ ok: true, id, ensName: ensName ?? null });
});

function startRound(spec: string, bounty: string, sections?: Array<{ id: string; spec: string }>) {
  const id = `round-${Date.now()}`;
  db.prepare(`INSERT INTO requests (id, spec, bounty, status) VALUES (?, ?, ?, 'running')`).run(
    id,
    spec,
    bounty
  );

  const agents = createConfiguredAgents();
  for (const a of agents) {
    db.prepare(`INSERT OR IGNORE INTO agents (id, ens_name, capabilities) VALUES (?, ?, ?)`).run(
      a.name,
      `${a.name}.warfare.eth`,
      "solidity,audit"
    );
  }

  console.log(`[${id}] Starting match with ${agents.map((a) => a.name).join(", ")}...`);
  runMatch({ matchId: id, section: "main", spec, sections, agents, dbPath: DB_PATH })
    .then(({ scores }) => {
      console.log(`[${id}] Match finished. Scores:`, scores);
      db.prepare(`UPDATE requests SET status = 'completed' WHERE id = ?`).run(id);
    })
    .catch((err) => {
      console.error(`[${id}] Match failed:`, err);
      db.prepare(`UPDATE requests SET status = 'failed' WHERE id = ?`).run(id);
    });

  return {
    ok: true,
    roundId: id,
    spec,
    bounty,
    status: "running",
    agents: getAgentConfig().map((c) => ({ id: c.id, model: c.model })),
  };
}

app.post("/requests", (req, res) => {
  const { spec, bounty } = req.body as { spec?: string; bounty?: string };
  if (!spec || !bounty) {
    res.status(400).json({ error: "spec and bounty are required" });
    return;
  }
  res.status(201).json(startRound(spec, bounty));
});

app.post("/rounds", (req, res) => {
  const { spec, bounty, sections } = req.body as {
    spec?: string;
    bounty?: string;
    sections?: Array<{ id: string; spec: string }>;
  };
  if (!spec || !bounty) {
    res.status(400).json({ error: "spec and bounty are required" });
    return;
  }
  res.status(201).json(startRound(spec, bounty, sections));
});

app.get("/rounds/:id/stream", (req, res) => {
  const roundId = req.params.id;
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders();

  const send = (ev: StreamEvent) => {
    res.write(`data: ${JSON.stringify(ev)}\n\n`);
  };

  // Replay persisted events for this round
  const past = db
    .prepare(`SELECT payload FROM stream_events WHERE match_id = ? ORDER BY id ASC`)
    .all(roundId) as Array<{ payload: string }>;

  let alreadyCompleted = false;
  for (const row of past) {
    try {
      const parsed = JSON.parse(row.payload) as StreamEvent;
      send(parsed);
      if (parsed.type === "round_completed") alreadyCompleted = true;
    } catch {
      // ignore malformed row
    }
  }

  if (alreadyCompleted) {
    res.end();
    return;
  }

  const onEvent = (ev: StreamEvent) => {
    send(ev);
    if (ev.type === "round_completed") {
      matchBus.off(roundId, onEvent);
      res.end();
    }
  };

  matchBus.on(roundId, onEvent);
  req.on("close", () => {
    matchBus.off(roundId, onEvent);
  });
});

app.get("/rounds", (_req, res) => {
  const rows = db
    .prepare(`SELECT id, spec, bounty, status, created_at FROM requests ORDER BY created_at DESC, rowid DESC LIMIT 50`)
    .all();
  res.json({ rounds: rows });
});

app.post("/raids/:id/explain", async (req, res) => {
  const raidKey = req.params.id;
  const { evidence, requirement } = req.body as { evidence?: string; requirement?: string };
  if (!evidence) {
    res.status(400).json({ error: "evidence is required" });
    return;
  }

  const cached = db
    .prepare(`SELECT explanation FROM raid_explanations WHERE raid_key = ?`)
    .get(raidKey) as { explanation: string } | undefined;
  if (cached) {
    res.json({ raidId: raidKey, cached: true, explanation: cached.explanation });
    return;
  }

  const prompt = `Explain this smart contract security finding in exactly 3 short sentences for someone new to Solidity. Never decide validity; only explain what happened.\n${requirement ? `Requirement: ${requirement}\n` : ""}Evidence:\n${evidence.slice(0, 600)}`;
  const aiText = await narrateEvent(prompt);
  if (!aiText) {
    res.status(503).json({ error: "AI explanation unavailable (check GROQ_API_KEY)" });
    return;
  }

  db.prepare(`INSERT OR REPLACE INTO raid_explanations (raid_key, explanation) VALUES (?, ?)`).run(
    raidKey,
    aiText
  );
  res.json({ raidId: raidKey, cached: false, explanation: aiText });
});

app.get("/rounds/:id/repo", async (req, res) => {
  const roundId = req.params.id;
  const repoDir = join(WORKSPACES_ROOT, roundId);
  try {
    const summary = await getRepoSummary(repoDir);
    const statusRow = db
      .prepare(`SELECT build_status, tests_passed, tests_failed, commit_hash, fallbacks FROM repo_status WHERE match_id = ?`)
      .get(roundId) as Record<string, unknown> | undefined;
    res.json({
      roundId,
      branches: summary.branches,
      commits: summary.commits,
      integratedBuild: statusRow
        ? {
            build: statusRow.build_status,
            tests: { passed: Number(statusRow.tests_passed), failed: Number(statusRow.tests_failed) },
            commitHash: statusRow.commit_hash,
            fallbacks: JSON.parse(String(statusRow.fallbacks || "[]")),
          }
        : null,
    });
  } catch {
    res.status(404).json({ error: "Workspace repo not found for round" });
  }
});

app.get("/rounds/:id/download", async (req, res) => {
  const roundId = req.params.id;
  const repoDir = join(WORKSPACES_ROOT, roundId);
  try {
    const zipPath = await exportIntegratedZip(repoDir, roundId);
    res.download(zipPath, `agentic-warfare-${roundId}.zip`);
  } catch (err) {
    res.status(404).json({ error: err instanceof Error ? err.message : "Zip export failed" });
  }
});

app.get("/rounds/:id/events", (req, res) => {
  const roundId = req.params.id;
  const actor = typeof req.query.actor === "string" ? req.query.actor.trim() : "";

  const roundMeta = db
    .prepare(`SELECT id, spec, bounty, status, created_at FROM requests WHERE id = ?`)
    .get(roundId) as Record<string, unknown> | undefined;

  const streamRows = db
    .prepare(`SELECT id, payload, created_at FROM stream_events WHERE match_id = ? ORDER BY id ASC`)
    .all(roundId) as Array<{ id: number; payload: string; created_at: string }>;

  let streamEvents = streamRows.map((r) => ({
    id: r.id,
    createdAt: r.created_at,
    ...(JSON.parse(r.payload) as Record<string, unknown>),
  })) as Array<Record<string, unknown>>;

  if (actor) {
    streamEvents = streamEvents.filter(
      (ev) => ev.agent === actor || ev.attacker === actor || ev.target === actor
    );
  }

  const rawRows = db
    .prepare(`SELECT * FROM events WHERE match_id = ? ORDER BY id ASC`)
    .all(roundId) as Array<Record<string, unknown>>;
  const events = actor
    ? rawRows.filter((e) => e.agent_id === actor || e.target_id === actor)
    : rawRows;

  res.json({
    roundId,
    round: roundMeta ?? null,
    actor: actor || null,
    events,
    streamEvents,
  });
});

app.get("/league", (_req, res) => {
  const agentRows = db.prepare(`SELECT id, ens_name, capabilities FROM agents`).all() as Array<{
    id: string;
    ens_name: string | null;
    capabilities: string | null;
  }>;
  const agentIds = agentRows.map((a) => a.id);
  if (agentIds.length === 0) {
    res.json({ league: [] });
    return;
  }

  const eventRows = db.prepare(`SELECT * FROM events`).all() as Array<Record<string, unknown>>;
  const raids: RaidRecord[] = eventRows
    .filter((e) => e.phase === "verify" && e.target_id)
    .map((e) => ({
      attackerId: String(e.agent_id),
      targetId: String(e.target_id),
      valid: Boolean(e.valid),
    }));
  const patches: PatchRecord[] = eventRows
    .filter((e) => e.phase === "reverify")
    .map((e) => ({
      agentId: String(e.agent_id),
      fixed: e.patch_outcome === "fixed",
    }));

  const ranked = computeScoresAndSplits(agentIds, raids, patches).map((r) => {
    const meta = agentRows.find((a) => a.id === r.agentId);
    return { ...r, ensName: meta?.ens_name ?? null, capabilities: meta?.capabilities ?? null };
  });
  res.json({ league: ranked });
});

app.listen(PORT, () => {
  console.log(`Backend listening on http://localhost:${PORT}`);
});
