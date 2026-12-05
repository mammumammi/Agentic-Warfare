import assert from "node:assert/strict";
import {
  RULES_CONFIG,
  evaluateRaidRules,
  planSectionSpec,
  validateRaidArtifact,
} from "./rules.js";

function main() {
  const agents = ["a1", "a2", "a3", "a4"];
  const owners = { a1: "owner-1", a2: "owner-2", a3: "owner-3", a4: "owner-2" };

  // Planner emits R1..Rn and frozen interface path
  const planned = planSectionSpec("vault", "Deposit ETH safely. Withdraw only deposited balance.");
  assert.equal(planned.requirements.length, 2);
  assert.equal(planned.requirements[0].id, "R1");
  assert.equal(planned.interfacePath, "interfaces/ISectionVault.sol");

  // Artifact limits: >150 lines rejected, disallowed import rejected
  const tooLong = Array(151).fill("// line").join("\n");
  assert.equal(
    validateRaidArtifact({
      attackerId: "a2",
      targetId: "a1",
      type: "SECURITY",
      severity: "high",
      rootCause: "reentrancy",
      valid: true,
      testSource: tooLong,
    }).ok,
    false
  );
  assert.equal(
    validateRaidArtifact({
      attackerId: "a2",
      targetId: "a1",
      type: "SECURITY",
      severity: "high",
      rootCause: "reentrancy",
      valid: true,
      testSource: `import "forge-std/Test.sol";\ncontract X {}`,
    }).ok,
    false
  );

  // Rule tests: valid, invalid, duplicate, same-owner, self-fail, patch recovery
  const res = evaluateRaidRules({
    agentIds: agents,
    owners,
    attackerFailsRequirement: (attacker, reqId) => attacker === "a3" && reqId === "R1",
    raids: [
      // 1. Valid high raid: a2 -> a1 (+30 / -30)
      { attackerId: "a2", targetId: "a1", type: "SECURITY", severity: "high", rootCause: "reentrancy", valid: true },
      // 2. Duplicate same rootCause on a1: ignored (0 / 0)
      { attackerId: "a3", targetId: "a1", type: "STATIC", severity: "high", rootCause: "reentrancy", valid: true },
      // 3. Invalid raid by a3: anti-spam penalty (-5 / 0)
      { attackerId: "a3", targetId: "a2", type: "SECURITY", severity: "medium", rootCause: "dos", valid: false },
      // 4. Same owner (a2 & a4 both owner-2): ignored (0 / 0)
      { attackerId: "a4", targetId: "a2", type: "SECURITY", severity: "high", rootCause: "auth", valid: true },
      // 5. Self-fail (a3 also fails R1): 0 to a3, -20 to a1
      { attackerId: "a3", targetId: "a1", type: "LOGIC/SPEC", severity: "medium", requirementId: "R1", rootCause: "missing-R1", valid: true },
    ],
    patches: [{ agentId: "a1", fixed: true }],
  });

  assert.equal(res.decisions[0].outcome, "counted");
  assert.equal(res.decisions[1].outcome, "duplicate_ignored");
  assert.equal(res.decisions[2].outcome, "invalid_penalty");
  assert.equal(res.decisions[3].outcome, "same_owner_ignored");
  assert.equal(res.decisions[4].outcome, "self_fail_no_attacker_points");

  // Final expected scores:
  // a1: 100 - 30 - 20 + 15 (patch) = 65
  // a2: 100 + 30 = 130
  // a3: 100 - 5 + 0 (self-fail) = 95
  // a4: 100 (same owner ignored)
  assert.equal(res.scores.a1, 65);
  assert.equal(res.scores.a2, 130);
  assert.equal(res.scores.a3, 95);
  assert.equal(res.scores.a4, 100);

  console.log("RULES SUMMARY:", res.decisions.map((d) => `${d.attackerId}->${d.targetId}:${d.outcome}(${d.attackerDelta}/${d.targetDelta})`).join(", "));
  console.log("FINAL SCORES:", res.scores, "base=", RULES_CONFIG.baseScore);
}

main();
