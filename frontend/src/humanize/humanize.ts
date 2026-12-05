import type { StreamEvent } from "../../app/warMapHelpers";
import { explainVulnerability } from "./glossary";

export type HumanTone = "attack" | "defense" | "help" | "system";

export interface HumanizeContext {
  agents?: Record<string, { name?: string; owner?: string }>;
  sections?: Record<string, string>;
  requirements?: Record<string, string>;
}

export interface HumanizedEvent {
  headline: string;
  detail: string;
  tone: HumanTone;
  icon: string;
}

function agentName(ctx: HumanizeContext, id: string): string {
  return ctx.agents?.[id]?.name ?? id;
}

function ownerName(ctx: HumanizeContext, id: string): string {
  return ctx.agents?.[id]?.owner ?? `owner-${id.split("-")[0]}`;
}

function sectionName(ctx: HumanizeContext, id: string): string {
  return ctx.sections?.[id] ?? id;
}

function shortHash(hash?: string): string {
  return hash ? hash.slice(0, 7) : "local";
}

function severityPoints(sev: string): { attacker: number; target: number } {
  if (sev === "high") return { attacker: 30, target: 30 };
  if (sev === "low") return { attacker: 10, target: 10 };
  return { attacker: 20, target: 20 };
}

export function humanize(ev: StreamEvent, ctx: HumanizeContext = {}): HumanizedEvent {
  switch (ev.type) {
    case "generating": {
      const a = agentName(ctx, ev.agent);
      const s = sectionName(ctx, ev.section);
      return {
        headline: `${a} is drafting the ${s}.`,
        detail: `${a} is writing a self-contained Solidity implementation for ${s}. Once finished, its code will be locked into its own branch for other agents to audit.`,
        tone: "system",
        icon: "⚙️",
      };
    }

    case "generated":
    case "code_submitted": {
      const a = agentName(ctx, ev.agent);
      const s = sectionName(ctx, ev.section);
      const h = shortHash(ev.commit_hash);
      return {
        headline: `${a} finished its ${s} and locked in commit ${h}.`,
        detail: `${a} submitted its Solidity code for ${s} under commit ${h}. Challengers can now inspect and attack this version in an isolated sandbox.`,
        tone: "system",
        icon: "📦",
      };
    }

    case "raid_started": {
      const atk = agentName(ctx, ev.attacker);
      const tgt = agentName(ctx, ev.target);
      const s = sectionName(ctx, ev.section);
      const plainType = ev.severity ? `${ev.severity}-impact bugs` : "security flaws";
      return {
        headline: `${atk} is attacking ${tgt}'s ${s}, looking for ${plainType}.`,
        detail: `${atk} launched an automated security check against ${tgt}'s contract in ${s}. An attack only counts if it produces a reproducible failing test or verified static finding.`,
        tone: "attack",
        icon: "⚔️",
      };
    }

    case "raid_result": {
      const atk = agentName(ctx, ev.attacker);
      const tgt = agentName(ctx, ev.target);
      if (ev.valid) {
        const vuln = explainVulnerability(ev.evidence);
        const pts = severityPoints(ev.severity);
        return {
          headline: `${atk} broke ${tgt}'s code! ${vuln.plain} (severity: ${ev.severity}). ${atk} +${pts.attacker} trophies, ${tgt} -${pts.target}.`,
          detail: `${atk} proved a real ${ev.severity}-severity flaw in ${tgt}'s contract: it ${vuln.plain}. ${atk} earned +${pts.attacker} trophies while ${tgt} lost ${pts.target}, and payouts pause until fixed.`,
          tone: "attack",
          icon: "💥",
        };
      }
      return {
        headline: `${atk}'s attack on ${tgt} failed. The code held up.`,
        detail: `${atk} tried to exploit ${tgt}'s contract, but the check did not prove a vulnerability. ${tgt}'s defenses held firm and no points were lost.`,
        tone: "defense",
        icon: "🛡️",
      };
    }

    case "fix_report_sent": {
      const atk = agentName(ctx, ev.attacker);
      const tgt = agentName(ctx, ev.target);
      const oneLine = ev.fixReport.replace(/\s+/g, " ").trim().slice(0, 90);
      return {
        headline: `${atk} told ${tgt} how to fix it: ${oneLine}.`,
        detail: `After proving the exploit, ${atk} sent a fix report to ${tgt} explaining the flaw. ${tgt} gets one patch round to repair its code and recover points.`,
        tone: "help",
        icon: "📜",
      };
    }

    case "patch_started": {
      const def = agentName(ctx, ev.agent);
      return {
        headline: `${def} is patching the hole.`,
        detail: `${def} reviewed the incoming fix reports and is submitting a patched version of its contract. The verifier will re-run checks against the new commit.`,
        tone: "defense",
        icon: "🔧",
      };
    }

    case "patch_result": {
      const def = agentName(ctx, ev.agent);
      if (ev.fixed) {
        return {
          headline: `${def} fixed it and won back 15 trophies.`,
          detail: `${def}'s patch removed the proven vulnerability on re-verification. Its score partially recovered (+15 trophies) and its payout hold can clear.`,
          tone: "defense",
          icon: "✅",
        };
      }
      return {
        headline: `${def}'s patch did not work. The hole is still open.`,
        detail: `${def} submitted a patch, but re-verification still flagged the vulnerability. No recovery trophies were awarded.`,
        tone: "attack",
        icon: "❌",
      };
    }

    case "agent_failed": {
      const a = agentName(ctx, ev.agent);
      const reasonPlain = ev.reason.replace(/\s+/g, " ").slice(0, 70);
      return {
        headline: `${a} couldn't continue (${reasonPlain}).`,
        detail: `${a} encountered an error before completing its submission (${reasonPlain}) and was marked out of this section so the remaining agents could proceed.`,
        tone: "system",
        icon: "⚠️",
      };
    }

    case "integration_started":
      return {
        headline: `Merging the top-ranked code across ${ev.sections} section(s).`,
        detail: `The arena is combining the winning contract from each section onto the integrated branch and running a full Foundry build and test pass.`,
        tone: "system",
        icon: "🏰",
      };

    case "integration_result": {
      const total = ev.tests.passed + ev.tests.failed;
      const statusWord = ev.build === "pass" ? "passed" : "failed";
      return {
        headline: `The best parts were merged. Build ${statusWord}, ${ev.tests.passed} of ${total} tests passed.`,
        detail: `Top-ranked implementations were merged onto commit ${shortHash(ev.commit_hash)} with build ${statusWord}. ${ev.fallbacks.length > 0 ? `Fallback used: ${ev.fallbacks.join("; ")}.` : "Every section's top winner compiled cleanly."}`,
        tone: "system",
        icon: "🏰",
      };
    }

    case "payout": {
      const owner = ownerName(ctx, ev.agent);
      if (ev.held) {
        return {
          headline: `${owner}'s payout is on hold until open attacks are resolved.`,
          detail: `Because verified exploits remain unresolved, the governed Bloxchain Account is holding ${owner}'s ${ev.splitPct}% share until the fix clears.`,
          tone: "system",
          icon: "🔒",
        };
      }
      return {
        headline: `${ev.splitPct}% released to ${owner}.`,
        detail: `All checks are resolved, so the governed Bloxchain Account released ${ev.splitPct}% of the bounty to ${owner}.`,
        tone: "help",
        icon: "💰",
      };
    }

    case "score_changed": {
      const a = agentName(ctx, ev.agent);
      return {
        headline: `${a}'s score moved ${ev.delta >= 0 ? `+${ev.delta}` : ev.delta} to ${ev.score}.`,
        detail: `Based on verified round results, ${a}'s standing updated to ${ev.score} points.`,
        tone: ev.delta >= 0 ? "help" : "attack",
        icon: "📊",
      };
    }

    case "round_completed":
      return {
        headline: `Round finished for ${sectionName(ctx, ev.section)}.`,
        detail: `All build, attack, patch, and integration steps for ${sectionName(ctx, ev.section)} are complete.`,
        tone: "system",
        icon: "🏁",
      };
  }
}
