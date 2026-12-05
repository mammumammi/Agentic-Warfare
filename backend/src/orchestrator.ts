import { DatabaseSync } from "node:sqlite";
import { EventEmitter } from "node:events";
import { AgentAdapter } from "./agents.js";
import { verifyGitRaid } from "./verifier.js";
import { SCORING_CONFIG } from "./scoring.js";
import { narrateEvent } from "./narrator.js";
import {
  initRoundRepo,
  commitAgentCode,
  commitRaidBranch,
  commitFixReport,
  commitAgentPatch,
  integrateTopAgents,
  type IntegrationResult,
} from "./gitWorkspace.js";

export type StreamEvent =
  | { type: "generating"; section: string; agent: string; model?: string; narration?: string }
  | { type: "generated"; section: string; agent: string; code: string; commit_hash?: string; narration?: string }
  | { type: "code_submitted"; section: string; agent: string; branch: string; commit_hash: string }
  | { type: "agent_failed"; section: string; agent: string; reason: string; narration?: string }
  | { type: "raid_started"; section: string; attacker: string; target: string; narration?: string }
  | {
      type: "raid_result";
      section: string;
      attacker: string;
      target: string;
      valid: boolean;
      kind: string;
      severity: string;
      evidence: string;
      commit_hash?: string;
      raid_commit_hash?: string;
      narration?: string;
    }
  | { type: "score_changed"; section: string; agent: string; score: number; delta: number; narration?: string }
  | { type: "fix_report_sent"; section: string; attacker: string; target: string; fixReport: string; commit_hash?: string; narration?: string }
  | { type: "patch_started"; section: string; agent: string; narration?: string }
  | { type: "patch_result"; section: string; agent: string; fixed: boolean; evidence: string; diffSummary?: string; commit_hash?: string; narration?: string }
  | { type: "integration_started"; sections: number }
  | { type: "integration_result"; build: "pass" | "fail"; tests: { passed: number; failed: number }; fallbacks: string[]; commit_hash: string }
  | { type: "round_completed"; section: string; scores: Record<string, number>; narration?: string };

export const matchBus = new EventEmitter();
matchBus.setMaxListeners(50);

export interface MatchEvent {
  id?: number;
  matchId: string;
  section: string;
  phase: "generate" | "raid" | "verify" | "patch" | "reverify" | "agent_failed";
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
    );
    CREATE TABLE IF NOT EXISTS stream_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      match_id TEXT NOT NULL,
      payload TEXT NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS repo_status (
      match_id TEXT PRIMARY KEY,
      repo_dir TEXT NOT NULL,
      build_status TEXT NOT NULL,
      tests_passed INTEGER NOT NULL,
      tests_failed INTEGER NOT NULL,
      commit_hash TEXT NOT NULL,
      fallbacks TEXT NOT NULL,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
  `);
  return db;
}

function emitStream(db: DatabaseSync, matchId: string, ev: StreamEvent): void {
  db.prepare(`INSERT INTO stream_events (match_id, payload) VALUES (?, ?)`).run(
    matchId,
    JSON.stringify(ev)
  );
  matchBus.emit(matchId, ev);
}

function logEvent(db: DatabaseSync, ev: MatchEvent): void {
  db.prepare(`
    INSERT INTO events (match_id, section, phase, agent_id, target_id, valid, kind, severity, evidence, patch_outcome)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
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
  sections?: Array<{ id: string; spec: string }>;
  agents: AgentAdapter[];
  dbPath?: string;
}): Promise<{
  scores: Record<string, number>;
  events: MatchEvent[];
  repoDir: string;
  integration: IntegrationResult;
}> {
  const { matchId, section, spec, agents, dbPath = ":memory:" } = params;
  if (agents.length < 3 || agents.length > 5) {
    throw new Error("Section must have 3-5 agents");
  }
  const sectionList =
    params.sections && params.sections.length > 0
      ? params.sections.slice(0, 4)
      : [{ id: section, spec }];

  const db = initDb(dbPath);
  const repoDir = await initRoundRepo({ roundId: matchId, sections: sectionList });

  const scores: Record<string, number> = {};
  for (const a of agents) {
    scores[a.name] = SCORING_CONFIG.baseScore;
  }

  const rankedBySection: Array<{ sectionNum: number; rankedAgentIds: string[] }> = [];

  for (let sIdx = 0; sIdx < sectionList.length; sIdx++) {
    const secNum = sIdx + 1;
    const sec = sectionList[sIdx];
    const sectionScores: Record<string, number> = {};
    const codeByAgent: Record<string, string> = {};
    const branchByAgent: Record<string, { branch: string; commitHash: string; targetRelPath: string }> = {};
    const fixReports: Record<string, Array<{ raidBranch: string; raidId: string; attackerId: string; report: string }>> = {};

    for (const a of agents) {
      sectionScores[a.name] = SCORING_CONFIG.baseScore;
      fixReports[a.name] = [];
    }

    // 1. Parallel generate
    const genResults = await Promise.allSettled(
      agents.map(async (agent) => {
        console.log(`[${matchId}] [s${secNum}] [generate] ${agent.name} starting...`);
        emitStream(db, matchId, { type: "generating", section: sec.id, agent: agent.name });
        const gen = await agent.generate(sec.spec);
        console.log(`[${matchId}] [s${secNum}] [generate] ${agent.name} -> ${gen.ok ? "OK" : gen.error}`);
        return { agent, gen };
      })
    );

    const healthyAgents: AgentAdapter[] = [];
    for (const r of genResults) {
      if (r.status === "fulfilled" && r.value.gen.ok && r.value.gen.solidity) {
        const { agent, gen } = r.value;
        codeByAgent[agent.name] = gen.solidity!;
        const committed = await commitAgentCode({
          repoDir,
          sectionNum: secNum,
          agentId: agent.name,
          solCode: gen.solidity!,
        });
        branchByAgent[agent.name] = committed;
        healthyAgents.push(agent);

        emitStream(db, matchId, {
          type: "code_submitted",
          section: sec.id,
          agent: agent.name,
          branch: committed.branch,
          commit_hash: committed.commitHash,
        });
        emitStream(db, matchId, {
          type: "generated",
          section: sec.id,
          agent: agent.name,
          code: gen.solidity!,
          commit_hash: committed.commitHash,
        });
        logEvent(db, {
          matchId,
          section: sec.id,
          phase: "generate",
          agentId: agent.name,
          targetId: null,
          valid: true,
          kind: null,
          severity: null,
          evidence: gen.solidity!,
          patchOutcome: null,
        });
      } else {
        const agentName = r.status === "fulfilled" ? r.value.agent.name : "unknown";
        const reason =
          r.status === "fulfilled" ? (r.value.gen.error ?? "Generate failed") : String(r.reason);
        emitStream(db, matchId, { type: "agent_failed", section: sec.id, agent: agentName, reason });
        logEvent(db, {
          matchId,
          section: sec.id,
          phase: "agent_failed",
          agentId: agentName,
          targetId: null,
          valid: false,
          kind: null,
          severity: null,
          evidence: reason,
          patchOutcome: null,
        });
      }
    }

    if (healthyAgents.length >= 2) {
      // 2. All-vs-all raid + worktree verify
      let raidCounter = 0;
      for (const attacker of healthyAgents) {
        for (const defender of healthyAgents) {
          if (attacker.name === defender.name) continue;
          const targetSol = codeByAgent[defender.name];
          const targetMeta = branchByAgent[defender.name];
          if (!targetSol || !targetMeta) continue;

          raidCounter++;
          const raidId = `r${secNum}-${raidCounter}`;
          emitStream(db, matchId, {
            type: "raid_started",
            section: sec.id,
            attacker: attacker.name,
            target: defender.name,
          });

          const raidOut = await attacker.raid(targetSol);
          const hasTest = Boolean(raidOut.ok && raidOut.solidity);
          const raidCommitted = await commitRaidBranch({
            repoDir,
            sectionNum: secNum,
            attackerId: attacker.name,
            targetId: defender.name,
            raidId,
            raidTestSol: hasTest ? raidOut.solidity : undefined,
          });

          let verifyRes = await verifyGitRaid({
            repoDir,
            targetBranch: targetMeta.branch,
            raidBranch: raidCommitted.branch,
            raidType: hasTest ? "SECURITY" : "STATIC",
            targetRelPath: targetMeta.targetRelPath,
            raidTestRelPath: hasTest ? raidCommitted.raidTestRelPath : undefined,
          });

          if (!verifyRes.valid && hasTest) {
            verifyRes = await verifyGitRaid({
              repoDir,
              targetBranch: targetMeta.branch,
              raidBranch: raidCommitted.branch,
              raidType: "STATIC",
              targetRelPath: targetMeta.targetRelPath,
            });
          }

          console.log(`[${matchId}] [s${secNum}] [verify] ${attacker.name} -> ${defender.name}: valid=${verifyRes.valid}`);
          const raidNarration = await narrateEvent(
            `Raid by ${attacker.name} on ${defender.name}: valid=${verifyRes.valid}, tool=${verifyRes.kind}, severity=${verifyRes.severity}, evidence=${verifyRes.evidence.slice(0, 250)}`
          );

          emitStream(db, matchId, {
            type: "raid_result",
            section: sec.id,
            attacker: attacker.name,
            target: defender.name,
            valid: verifyRes.valid,
            kind: verifyRes.kind,
            severity: verifyRes.severity,
            evidence: verifyRes.evidence,
            commit_hash: verifyRes.targetCommit,
            raid_commit_hash: verifyRes.raidCommit,
            narration: raidNarration,
          });

          logEvent(db, {
            matchId,
            section: sec.id,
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
            scores[attacker.name] += SCORING_CONFIG.attackerBonus;
            sectionScores[attacker.name] += SCORING_CONFIG.attackerBonus;
            emitStream(db, matchId, {
              type: "score_changed",
              section: sec.id,
              agent: attacker.name,
              score: scores[attacker.name],
              delta: SCORING_CONFIG.attackerBonus,
            });

            const prev = scores[defender.name];
            scores[defender.name] = Math.max(SCORING_CONFIG.minScore, prev - SCORING_CONFIG.targetPenalty);
            sectionScores[defender.name] = Math.max(
              SCORING_CONFIG.minScore,
              sectionScores[defender.name] - SCORING_CONFIG.targetPenalty
            );
            emitStream(db, matchId, {
              type: "score_changed",
              section: sec.id,
              agent: defender.name,
              score: scores[defender.name],
              delta: scores[defender.name] - prev,
            });

            const report = raidOut.fixReport ?? verifyRes.evidence;
            const fixCommit = await commitFixReport({
              repoDir,
              raidBranch: raidCommitted.branch,
              raidId,
              attackerId: attacker.name,
              fixReport: report,
            });
            fixReports[defender.name].push({
              raidBranch: raidCommitted.branch,
              raidId,
              attackerId: attacker.name,
              report,
            });
            emitStream(db, matchId, {
              type: "fix_report_sent",
              section: sec.id,
              attacker: attacker.name,
              target: defender.name,
              fixReport: report,
              commit_hash: fixCommit,
            });
          }
        }
      }

      // 3. One patch round + re-verify against new commit hash
      for (const defender of healthyAgents) {
        const reports = fixReports[defender.name];
        if (reports.length === 0) continue;

        emitStream(db, matchId, { type: "patch_started", section: sec.id, agent: defender.name });
        const patchOut = await defender.patch(
          codeByAgent[defender.name],
          reports.map((r) => r.report).join("\n")
        );
        const patchedSol =
          patchOut.ok && patchOut.solidity ? patchOut.solidity : codeByAgent[defender.name];

        const patchCommitted = await commitAgentPatch({
          repoDir,
          sectionNum: secNum,
          agentId: defender.name,
          patchedSol,
        });

        const reverify = await verifyGitRaid({
          repoDir,
          targetBranch: patchCommitted.branch,
          raidBranch: reports[0].raidBranch,
          raidType: "STATIC",
          targetRelPath: branchByAgent[defender.name].targetRelPath,
        });

        const fixed = !reverify.valid;
        const outcome = fixed ? "fixed" : "still_vulnerable";
        const patchNarration = await narrateEvent(
          `Patch by ${defender.name}: fixed=${fixed}, diff=${patchCommitted.diffSummary}, commit=${patchCommitted.commitHash.slice(0, 7)}`
        );

        emitStream(db, matchId, {
          type: "patch_result",
          section: sec.id,
          agent: defender.name,
          fixed,
          evidence: reverify.evidence,
          diffSummary: patchCommitted.diffSummary,
          commit_hash: patchCommitted.commitHash,
          narration: patchNarration,
        });

        if (fixed) {
          scores[defender.name] += SCORING_CONFIG.patchRecovery;
          sectionScores[defender.name] += SCORING_CONFIG.patchRecovery;
          emitStream(db, matchId, {
            type: "score_changed",
            section: sec.id,
            agent: defender.name,
            score: scores[defender.name],
            delta: SCORING_CONFIG.patchRecovery,
          });
        }

        logEvent(db, {
          matchId,
          section: sec.id,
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
    }

    const sortedSecAgents = healthyAgents
      .map((a) => a.name)
      .sort((a, b) => sectionScores[b] - sectionScores[a]);
    rankedBySection.push({ sectionNum: secNum, rankedAgentIds: sortedSecAgents });
  }

  // 4. Integration step
  emitStream(db, matchId, { type: "integration_started", sections: sectionList.length });
  const integration = await integrateTopAgents({ repoDir, rankedBySection });
  db.prepare(`
    INSERT OR REPLACE INTO repo_status (match_id, repo_dir, build_status, tests_passed, tests_failed, commit_hash, fallbacks)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    matchId,
    repoDir,
    integration.build,
    integration.tests.passed,
    integration.tests.failed,
    integration.commitHash,
    JSON.stringify(integration.fallbacks)
  );

  emitStream(db, matchId, {
    type: "integration_result",
    build: integration.build,
    tests: integration.tests,
    fallbacks: integration.fallbacks,
    commit_hash: integration.commitHash,
  });

  emitStream(db, matchId, { type: "round_completed", section, scores });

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
  return { scores, events, repoDir, integration };
}
