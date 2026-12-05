export type StreamEvent =
  | { type: "generating"; section: string; agent: string }
  | { type: "generated"; section: string; agent: string; code: string; commit_hash?: string }
  | { type: "code_submitted"; section: string; agent: string; branch: string; commit_hash: string }
  | { type: "agent_failed"; section: string; agent: string; reason: string }
  | { type: "raid_started"; section: string; attacker: string; target: string; severity?: string }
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
      txHash?: string;
    }
  | { type: "score_changed"; section: string; agent: string; score: number; delta: number }
  | { type: "fix_report_sent"; section: string; attacker: string; target: string; fixReport: string; commit_hash?: string }
  | { type: "patch_started"; section: string; agent: string }
  | { type: "patch_result"; section: string; agent: string; fixed: boolean; evidence: string; diffSummary?: string; commit_hash?: string; narration?: string }
  | { type: "integration_started"; sections: number }
  | { type: "integration_result"; build: "pass" | "fail"; tests: { passed: number; failed: number }; fallbacks: string[]; commit_hash: string }
  | { type: "payout"; section?: string; agent: string; splitPct: number; held: boolean; txHash?: string }
  | { type: "round_completed"; section: string; scores: Record<string, number> };

export interface BaseState {
  id: string;
  model: string;
  owner: string;
  section: string;
  score: number;
  cracks: number;
  trophies: number;
  status:
    | "idle"
    | "generating"
    | "ready"
    | "attacking"
    | "hit"
    | "deflected"
    | "patching"
    | "patched"
    | "cracked"
    | "failed";
  shield: "none" | "blue" | "green" | "cracked";
  helpReceived: boolean;
  failedReason?: string;
  lastAction: string;
  floatText?: string;
  bountyPct?: number;
  payoutHeld?: boolean;
}

export interface TerritoryMeta {
  id: string;
  label: string;
  fill: string;
  stroke: string;
  cx: number;
  cy: number;
  rx: number;
  ry: number;
}

const TERRITORY_NAMES = [
  "Vault Valley",
  "Escrow Citadel",
  "Staking Plains",
  "Bridge Bastion",
];

const TERRITORY_COLORS = [
  { fill: "rgba(16, 185, 129, 0.08)", stroke: "#10b981" },
  { fill: "rgba(59, 130, 246, 0.08)", stroke: "#3b82f6" },
  { fill: "rgba(245, 158, 11, 0.08)", stroke: "#f59e0b" },
  { fill: "rgba(168, 85, 247, 0.08)", stroke: "#a855f7" },
];

export function computeTerritories(sectionIds: string[]): TerritoryMeta[] {
  const list = sectionIds.length > 0 ? sectionIds.slice(0, 4) : ["main"];
  const n = list.length;
  const centers: Array<[number, number]> =
    n === 1
      ? [[500, 290]]
      : n === 2
        ? [
            [250, 290],
            [750, 290],
          ]
        : [
            [240, 175],
            [760, 175],
            [240, 415],
            [760, 415],
          ];

  return list.map((id, idx) => ({
    id,
    label: TERRITORY_NAMES[idx % TERRITORY_NAMES.length],
    fill: TERRITORY_COLORS[idx % TERRITORY_COLORS.length].fill,
    stroke: TERRITORY_COLORS[idx % TERRITORY_COLORS.length].stroke,
    cx: centers[idx][0],
    cy: centers[idx][1],
    rx: n === 1 ? 360 : 205,
    ry: n <= 2 ? 215 : 115,
  }));
}

export function computeBasePositions(
  bases: BaseState[],
  territories: TerritoryMeta[]
): Record<string, { x: number; y: number }> {
  const pos: Record<string, { x: number; y: number }> = {};
  for (const t of territories) {
    const inSec = bases.filter((b) => b.section === t.id);
    const count = inSec.length;
    inSec.forEach((b, i) => {
      if (count === 1) {
        pos[b.id] = { x: t.cx, y: t.cy };
      } else {
        const angle = (i / count) * Math.PI * 2 - Math.PI / 2;
        const radX = t.rx * 0.62;
        const radY = t.ry * 0.58;
        pos[b.id] = {
          x: Math.round(t.cx + Math.cos(angle) * radX),
          y: Math.round(t.cy + Math.sin(angle) * radY),
        };
      }
    });
  }
  return pos;
}

import { humanize } from "../src/humanize/humanize";

/**
 * Clean swap point for event humanization (UI-4).
 */
export function humanizeEvent(ev: StreamEvent): string {
  return humanize(ev).headline;
}
