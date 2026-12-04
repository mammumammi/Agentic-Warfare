import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { verifyTarget } from "./verifier.js";

async function main() {
  process.env.SUPER_SECRET_KEY = "should_never_leak";

  const vulnSol = await readFile("../samples/vulnerable_reentrancy.sol", "utf8");
  const safeSol = await readFile("../samples/safe_vault.sol", "utf8");

  // 1. Vulnerable sample -> valid=true
  const vulnRes = await verifyTarget({
    mode: "slither",
    targetSol: vulnSol,
    targetFilename: "vulnerable_reentrancy.sol",
  });
  console.log("1. Vulnerable sample (slither):", vulnRes.valid, vulnRes.severity);
  assert.equal(vulnRes.valid, true, "Expected vulnerable sample to yield valid=true");

  // 2. Safe sample -> valid=false
  const safeRes = await verifyTarget({
    mode: "slither",
    targetSol: safeSol,
    targetFilename: "safe_vault.sol",
  });
  console.log("2. Safe sample (slither):", safeRes.valid, safeRes.severity);
  assert.equal(safeRes.valid, false, "Expected safe sample to yield valid=false");

  // 3. Malicious test reading env vars -> fails safely (valid=false, no secret leaked)
  const maliciousTest = `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface Vm {
    function envString(string calldata name) external view returns (string memory);
}

contract ExploitTest {
    Vm constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    function testReadEnv() public view {
        string memory s = vm.envString("SUPER_SECRET_KEY");
        require(bytes(s).length > 0, "empty");
    }
}
`;
  const malRes = await verifyTarget({
    mode: "foundry",
    targetSol: safeSol,
    targetFilename: "SafeVault.sol",
    attackerTestSol: maliciousTest,
  });
  console.log("3. Malicious env-reading test (foundry):", malRes.valid);
  assert.equal(malRes.valid, false, "Expected env-reading test to fail safely");
  assert.equal(malRes.evidence.includes("should_never_leak"), false, "Secret must not appear in evidence");

  console.log("ALL VERIFIER TESTS PASSED");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
