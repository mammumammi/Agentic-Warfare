import assert from "node:assert/strict";
import { computeScoresAndSplits, SCORING_CONFIG } from "./scoring.js";

function main() {
  const agents = ["a1", "a2", "a3"];

  // 1. Valid raid: a2 raids a1 -> a2 +20, a1 -20
  const validRes = computeScoresAndSplits(
    agents,
    [{ attackerId: "a2", targetId: "a1", valid: true }],
    []
  );
  assert.equal(validRes.find((r) => r.agentId === "a2")?.score, SCORING_CONFIG.baseScore + 20);
  assert.equal(validRes.find((r) => r.agentId === "a1")?.score, SCORING_CONFIG.baseScore - 20);
  assert.equal(validRes[0].agentId, "a2");

  // 2. Failed raid: no score change
  const failedRes = computeScoresAndSplits(
    agents,
    [{ attackerId: "a2", targetId: "a1", valid: false }],
    []
  );
  assert.equal(failedRes.find((r) => r.agentId === "a2")?.score, SCORING_CONFIG.baseScore);
  assert.equal(failedRes.find((r) => r.agentId === "a1")?.score, SCORING_CONFIG.baseScore);

  // 3. Good patch: partial recovery (+10)
  const goodPatchRes = computeScoresAndSplits(
    agents,
    [{ attackerId: "a2", targetId: "a1", valid: true }],
    [{ agentId: "a1", fixed: true }]
  );
  assert.equal(goodPatchRes.find((r) => r.agentId === "a1")?.score, SCORING_CONFIG.baseScore - 20 + 10);

  // 4. Bad patch: no recovery
  const badPatchRes = computeScoresAndSplits(
    agents,
    [{ attackerId: "a2", targetId: "a1", valid: true }],
    [{ agentId: "a1", fixed: false }]
  );
  assert.equal(badPatchRes.find((r) => r.agentId === "a1")?.score, SCORING_CONFIG.baseScore - 20);

  // Bounty split sums to 100%
  const totalPct = goodPatchRes.reduce((s, r) => s + r.bountyPct, 0);
  assert.equal(totalPct, 100, "Bounty split must sum to 100%");

  console.log("SCORING TESTS PASSED:", goodPatchRes);
}

main();
