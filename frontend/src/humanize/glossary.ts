export function explainVulnerability(
  rawClassOrEvidence: string,
  requirementId?: string,
  requirementText?: string
): { label: string; plain: string } {
  const lower = rawClassOrEvidence.toLowerCase();

  if (requirementId || lower.includes("missing requirement") || lower.includes("logic")) {
    const rk = requirementId ?? "Rk";
    const req = requirementText ?? "the specification requirement";
    return {
      label: `missing requirement (${rk})`,
      plain: `the code doesn't do what requirement ${rk} says: ${req}`,
    };
  }
  if (lower.includes("reentranc")) {
    return {
      label: "reentrancy",
      plain: "tricked the contract into paying out twice before updating its records",
    };
  }
  if (lower.includes("access") || lower.includes("unprotected") || lower.includes("arbitrary-send") || lower.includes("onlyowner")) {
    return {
      label: "access control",
      plain: "a function anyone could call that should have been owner-only",
    };
  }
  if (lower.includes("round") || lower.includes("overflow") || lower.includes("underflow") || lower.includes("divide-before-multiply") || lower.includes("arithmetic")) {
    return {
      label: "rounding/overflow",
      plain: "the math lost or created money",
    };
  }
  if (lower.includes("dos") || lower.includes("denial") || lower.includes("locked-ether")) {
    return {
      label: "DoS",
      plain: "one failing step could freeze everyone's payouts",
    };
  }
  if (lower.includes("unchecked") || lower.includes("low-level-calls")) {
    return {
      label: "unchecked call",
      plain: "an external call wasn't checked and could fail silently",
    };
  }
  if (lower.includes("tx.origin") || lower.includes("tx-origin")) {
    return {
      label: "tx.origin",
      plain: "used tx.origin for authorization, which can be tricked via another contract",
    };
  }
  if (lower.includes("delegatecall")) {
    return {
      label: "delegatecall",
      plain: "allowed untrusted code to run inside the contract's own storage",
    };
  }
  if (lower.includes("oracle") || lower.includes("price")) {
    return {
      label: "oracle manipulation",
      plain: "trusted a price value that an attacker could skew in one transaction",
    };
  }

  const detector = rawClassOrEvidence.split(/[\s(:]/)[0] || "unknown";
  return {
    label: detector,
    plain: `${detector} technical issue`,
  };
}
