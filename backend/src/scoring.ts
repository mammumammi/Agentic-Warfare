export const SCORING_CONFIG = {
  baseScore: 100,
  attackerBonus: 20,
  targetPenalty: 20,
  patchRecovery: 10,
  minScore: 0,
} as const;

export interface RaidRecord {
  attackerId: string;
  targetId: string;
  valid: boolean;
}

export interface PatchRecord {
  agentId: string;
  fixed: boolean;
}

export interface RankedAgent {
  agentId: string;
  score: number;
  bountyPct: number;
  rank: number;
}

export function computeScoresAndSplits(
  agentIds: string[],
  raids: RaidRecord[],
  patches: PatchRecord[]
): RankedAgent[] {
  const scores: Record<string, number> = {};
  for (const id of agentIds) {
    scores[id] = SCORING_CONFIG.baseScore;
  }

  // Only verified raids affect scores
  for (const raid of raids) {
    if (!raid.valid) continue;
    if (scores[raid.attackerId] !== undefined) {
      scores[raid.attackerId] += SCORING_CONFIG.attackerBonus;
    }
    if (scores[raid.targetId] !== undefined) {
      scores[raid.targetId] = Math.max(
        SCORING_CONFIG.minScore,
        scores[raid.targetId] - SCORING_CONFIG.targetPenalty
      );
    }
  }

  // Partial recovery only if patch re-verifies as fixed
  for (const patch of patches) {
    if (!patch.fixed) continue;
    if (scores[patch.agentId] !== undefined) {
      scores[patch.agentId] += SCORING_CONFIG.patchRecovery;
    }
  }

  const totalScore = Object.values(scores).reduce((sum, s) => sum + s, 0);
  const sorted = [...agentIds].sort((a, b) => scores[b] - scores[a]);

  let allocatedPct = 0;
  return sorted.map((agentId, idx) => {
    const score = scores[agentId];
    let bountyPct: number;
    if (totalScore === 0) {
      bountyPct = idx === 0 ? 100 - Math.floor(100 / sorted.length) * (sorted.length - 1) : Math.floor(100 / sorted.length);
    } else if (idx === sorted.length - 1) {
      bountyPct = Math.max(0, 100 - allocatedPct);
    } else {
      bountyPct = Math.round((score / totalScore) * 100);
      allocatedPct += bountyPct;
    }
    return { agentId, score, bountyPct, rank: idx + 1 };
  });
}
