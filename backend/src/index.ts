import express from "express";
import cors from "cors";
import { initDb } from "./orchestrator.js";
import { computeScoresAndSplits, type RaidRecord, type PatchRecord } from "./scoring.js";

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
`);

app.get("/health", (_req, res) => {
  res.json({ status: "ok", service: "agentic-warfare-backend" });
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

app.post("/requests", (req, res) => {
  const { spec, bounty } = req.body as { spec?: string; bounty?: string };
  if (!spec || !bounty) {
    res.status(400).json({ error: "spec and bounty are required" });
    return;
  }
  const id = `round-${Date.now()}`;
  db.prepare(`INSERT INTO requests (id, spec, bounty, status) VALUES (?, ?, ?, 'open')`).run(
    id,
    spec,
    bounty
  );
  res.status(201).json({ ok: true, roundId: id, spec, bounty, status: "open" });
});

app.get("/rounds/:id/events", (req, res) => {
  const rows = db
    .prepare(`SELECT * FROM events WHERE match_id = ? ORDER BY id ASC`)
    .all(req.params.id);
  res.json({ roundId: req.params.id, events: rows });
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
