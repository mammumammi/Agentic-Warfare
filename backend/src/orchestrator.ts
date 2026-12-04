import { DatabaseSync } from "node:sqlite";
import { AgentAdapter } from "./agents.js";
import { verifyTarget, VerifyResult } from "./verifier.js";

export interface MatchEvent {
  id?: number;
  matchId: string;
  section: string;
  phase: "generate" | "raid" | "verify" | "patch" | "reverify";
  agentId: string;
  targetId: string | null;
  valid: boolean | null;
  kind: string | null;
  severity: string | null;
  evidence: string;
  patchOutcome: string | null;
}

export function initDb(dbPath: string): DatabaseSync {
  const db = new DatabaseSync(dbPath);
  db.exec(`
    CREATE TABLE IF NOT EXISTS events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      match_id TEXT NOT NULL,
      section TEXT NOT NULL,
      phase TEXT NOT NULL,
      agent_id TEXT NOT NULL,
      target_id TEXT,
      valid INTEGER,
      kind TEXT,
      severity TEXT,
      evidence TEXT NOT NULL,
      patch_outcome TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);
  return db;
}

function logEvent(db: DatabaseSync, ev: MatchEvent): void {
  const stmt = db.prepare(`
    INSERT INTO events (match_id, section, phase, agent_id, target_id, valid, kind, severity, evidence, patch_outcome)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  stmt.run(
    ev.matchId,
    ev.section,
    ev.phase,
    ev.agentId,
    ev.targetId,
    ev.valid === null ? null : ev.valid ? 1 : 0,
    ev.kind,
    ev.severity,
    ev.evidence,
    ev.patchOutcome
  );
}

export async function runMatch(params: {
  matchId: string;
  section: string;
  spec: string;
  agents: AgentAdapter[];
  dbPath?: string;
}): Promise<{ scores: Record<string, number>; events: MatchEvent[] }> {
  const { matchId, section, spec, agents, dbPath = ":memory:" } = params;
  if (agents.length < 3 || agents.length > 5) {
    throw new Error("Section must have 3-5 agents");
  }

  const db = initDb(dbPath);
  const codeByAgent: Record<string, string> = {};
  const scores: Record<string, number> = {};
  const fixReports: Record<string, string[]> = {};

  for (const a of agents) {
    scores[a.name] = 100;
    fixReports[a.name] = [];
  }

  // 1. Generate
  for (const agent of agents) {
    const gen = await agent.generate(spec);
    codeByAgent[agent.name] = gen.ok && gen.solidity ? gen.solidity : "";
    logEvent(db, {
      matchId,
      section,
      phase: "generate",
      agentId: agent.name,
      targetId: null,
      valid: gen.ok,
      kind: null,
      severity: null,
      evidence: gen.ok ? "Generated contract" : (gen.error ?? "Generate failed"),
      patchOutcome: null,
    });
  }

  // 2. All-vs-all raid + verify
  for (const attacker of agents) {
    for (const defender of agents) {
      if (attacker.name === defender.name) continue;
      const targetSol = codeByAgent[defender.name];
      if (!targetSol) continue;

      const raidOut = await attacker.raid(targetSol);
      let verifyRes: VerifyResult;

      if (raidOut.ok && raidOut.solidity) {
        verifyRes = await verifyTarget({
          mode: "foundry",
          targetSol,
          attackerTestSol: raidOut.solidity,
        });
      } else {
        // Fallback to real Slither verification on defender's code
        verifyRes = await verifyTarget({
          mode: "slither",
          targetSol,
        });
      }

      logEvent(db, {
        matchId,
        section,
        phase: "verify",
        agentId: attacker.name,
        targetId: defender.name,
        valid: verifyRes.valid,
        kind: verifyRes.kind,
        severity: verifyRes.severity,
        evidence: verifyRes.evidence,
        patchOutcome: null,
      });

      if (verifyRes.valid) {
        scores[attacker.name] += 20;
        scores[defender.name] -= 20;
        fixReports[defender.name].push(raidOut.fixReport ?? verifyRes.evidence);
      }
    }
  }

  // 3. One patch round + re-verify
  for (const defender of agents) {
    const reports = fixReports[defender.name];
    if (reports.length === 0) continue;

    const patchOut = await defender.patch(codeByAgent[defender.name], reports.join("\n"));
    const patchedSol = patchOut.ok && patchOut.solidity ? patchOut.solidity : codeByAgent[defender.name];

    const reverify = await verifyTarget({
      mode: "slither",
      targetSol: patchedSol,
    });

    const outcome = !reverify.valid ? "fixed" : "still_vulnerable";
    if (!reverify.valid) {
      scores[defender.name] += 10;
    }

    logEvent(db, {
      matchId,
      section,
      phase: "reverify",
      agentId: defender.name,
      targetId: null,
      valid: reverify.valid,
      kind: reverify.kind,
      severity: reverify.severity,
      evidence: reverify.evidence,
      patchOutcome: outcome,
    });
  }

  const rows = db.prepare("SELECT * FROM events WHERE match_id = ? ORDER BY id ASC").all(matchId) as Array<Record<string, unknown>>;
  const events: MatchEvent[] = rows.map((r) => ({
    id: Number(r.id),
    matchId: String(r.match_id),
    section: String(r.section),
    phase: r.phase as MatchEvent["phase"],
    agentId: String(r.agent_id),
    targetId: r.target_id ? String(r.target_id) : null,
    valid: r.valid === null ? null : Boolean(r.valid),
    kind: r.kind ? String(r.kind) : null,
    severity: r.severity ? String(r.severity) : null,
    evidence: String(r.evidence),
    patchOutcome: r.patch_outcome ? String(r.patch_outcome) : null,
  }));

  db.close();
  return { scores, events };
}
