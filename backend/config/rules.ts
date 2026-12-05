export type RaidType = "SECURITY" | "LOGIC/SPEC" | "STATIC";
export type Severity = "high" | "medium" | "low";

export const RULES_CONFIG = {
  baseScore: 100,
  minScore: 0,
  severityPoints: {
    high: { attacker: 30, targetPenalty: 30 },
    medium: { attacker: 20, targetPenalty: 20 },
    low: { attacker: 10, targetPenalty: 10 },
  },
  invalidRaidPenalty: 5,
  patchRecoveryPoints: 15,
  maxRaidTestLines: 150,
} as const;

export interface SectionRequirement {
  id: string; // e.g., "R1"
  text: string;
}

export interface PlannedSection {
  section: string;
  requirements: SectionRequirement[];
  interfacePath: string;
  interfaceSol: string;
}

export function planSectionSpec(section: string, prompt: string): PlannedSection {
  const safeName = section.replace(/[^a-zA-Z0-9]/g, "") || "Main";
  const interfaceName = `ISection${safeName.charAt(0).toUpperCase()}${safeName.slice(1)}`;
  const sentences = prompt
    .split(/[.;\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const requirements: SectionRequirement[] = (sentences.length > 0 ? sentences : [prompt.trim()]).map(
    (text, idx) => ({ id: `R${idx + 1}`, text })
  );

  const interfaceSol = [
    "// SPDX-License-Identifier: MIT",
    "pragma solidity ^0.8.24;",
    "",
    `interface ${interfaceName} {`,
    "    function deposit() external payable;",
    "    function withdraw(uint256 amount) external;",
    "}",
    "",
  ].join("\n");

  return {
    section,
    requirements,
    interfacePath: `interfaces/${interfaceName}.sol`,
    interfaceSol,
  };
}

export interface RaidSubmission {
  attackerId: string;
  targetId: string;
  type: RaidType;
  severity: Severity;
  requirementId?: string; // required when type === "LOGIC/SPEC"
  rootCause: string;
  valid: boolean;
  testSource?: string;
  targetFilename?: string;
  interfacePath?: string;
}

export interface PatchVerification {
  agentId: string;
  fixed: boolean;
}

export function validateRaidArtifact(sub: RaidSubmission): { ok: boolean; reason?: string } {
  if (sub.type === "LOGIC/SPEC" && !sub.requirementId) {
    return { ok: false, reason: "LOGIC/SPEC raid must declare requirementId (Rk)" };
  }
  if (sub.testSource !== undefined) {
    const lines = sub.testSource.split("\n");
    if (lines.length > RULES_CONFIG.maxRaidTestLines) {
      return {
        ok: false,
        reason: `Raid test exceeds ${RULES_CONFIG.maxRaidTestLines} lines (${lines.length})`,
      };
    }
    const allowedTarget = sub.targetFilename ?? "Target.sol";
    const allowedIface = sub.interfacePath ?? "interfaces/ISectionMain.sol";
    const importRegex = /^\s*import\s+(?:[^"']*["'])([^"']+)["']/gm;
    let m: RegExpExecArray | null;
    while ((m = importRegex.exec(sub.testSource)) !== null) {
      const imp = m[1];
      if (!imp.endsWith(allowedTarget) && !imp.endsWith(allowedIface)) {
        return { ok: false, reason: `Disallowed import: ${imp}` };
      }
    }
  }
  return { ok: true };
}

export interface RuleEvalResult {
  scores: Record<string, number>;
  decisions: Array<{
    attackerId: string;
    targetId: string;
    outcome: "counted" | "invalid_penalty" | "duplicate_ignored" | "same_owner_ignored" | "self_fail_no_attacker_points";
    attackerDelta: number;
    targetDelta: number;
  }>;
}

export function evaluateRaidRules(params: {
  agentIds: string[];
  raids: RaidSubmission[];
  patches: PatchVerification[];
  owners?: Record<string, string>;
  attackerFailsRequirement?: (attackerId: string, requirementId: string) => boolean;
}): RuleEvalResult {
  const { agentIds, raids, patches, owners = {}, attackerFailsRequirement } = params;
  const scores: Record<string, number> = {};
  for (const id of agentIds) {
    scores[id] = RULES_CONFIG.baseScore;
  }

  const seenRootCauses = new Set<string>();
  const decisions: RuleEvalResult["decisions"] = [];

  for (const r of raids) {
    // Rule: same-owner agents cannot earn/lose points raiding each other
    if (owners[r.attackerId] && owners[r.attackerId] === owners[r.targetId]) {
      decisions.push({
        attackerId: r.attackerId,
        targetId: r.targetId,
        outcome: "same_owner_ignored",
        attackerDelta: 0,
        targetDelta: 0,
      });
      continue;
    }

    if (!r.valid) {
      const prev = scores[r.attackerId] ?? RULES_CONFIG.baseScore;
      const next = Math.max(RULES_CONFIG.minScore, prev - RULES_CONFIG.invalidRaidPenalty);
      scores[r.attackerId] = next;
      decisions.push({
        attackerId: r.attackerId,
        targetId: r.targetId,
        outcome: "invalid_penalty",
        attackerDelta: next - prev,
        targetDelta: 0,
      });
      continue;
    }

    // Rule: duplicate raid (same target + root cause) -> no points
    const dedupKey = `${r.targetId}::${r.rootCause.toLowerCase().trim()}`;
    if (seenRootCauses.has(dedupKey)) {
      decisions.push({
        attackerId: r.attackerId,
        targetId: r.targetId,
        outcome: "duplicate_ignored",
        attackerDelta: 0,
        targetDelta: 0,
      });
      continue;
    }
    seenRootCauses.add(dedupKey);

    const pts = RULES_CONFIG.severityPoints[r.severity];
    const selfFailed =
      r.type === "LOGIC/SPEC" &&
      r.requirementId !== undefined &&
      attackerFailsRequirement?.(r.attackerId, r.requirementId) === true;

    const attackerDelta = selfFailed ? 0 : pts.attacker;
    scores[r.attackerId] = (scores[r.attackerId] ?? RULES_CONFIG.baseScore) + attackerDelta;

    const prevTarget = scores[r.targetId] ?? RULES_CONFIG.baseScore;
    const nextTarget = Math.max(RULES_CONFIG.minScore, prevTarget - pts.targetPenalty);
    scores[r.targetId] = nextTarget;

    decisions.push({
      attackerId: r.attackerId,
      targetId: r.targetId,
      outcome: selfFailed ? "self_fail_no_attacker_points" : "counted",
      attackerDelta,
      targetDelta: nextTarget - prevTarget,
    });
  }

  // Rule: verified patch recovers part of penalty
  for (const p of patches) {
    if (p.fixed && scores[p.agentId] !== undefined) {
      scores[p.agentId] += RULES_CONFIG.patchRecoveryPoints;
    }
  }

  return { scores, decisions };
}
