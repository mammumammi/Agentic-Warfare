"use client";

import { useEffect, useRef, useState } from "react";

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";
const EXPLORER_TX_BASE = "https://sepolia.etherscan.io/tx/";

type StreamEvent =
  | { type: "generating"; section: string; agent: string }
  | { type: "generated"; section: string; agent: string; code: string; commit_hash?: string }
  | { type: "code_submitted"; section: string; agent: string; branch: string; commit_hash: string }
  | { type: "agent_failed"; section: string; agent: string; reason: string }
  | { type: "raid_started"; section: string; attacker: string; target: string }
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
  | { type: "round_completed"; section: string; scores: Record<string, number> };

interface StoredStreamEvent {
  id: number;
  createdAt?: string;
  type: StreamEvent["type"];
  section?: string;
  agent?: string;
  attacker?: string;
  target?: string;
  code?: string;
  reason?: string;
  valid?: boolean;
  kind?: string;
  severity?: string;
  evidence?: string;
  score?: number;
  delta?: number;
  fixReport?: string;
  fixed?: boolean;
  diffSummary?: string;
  commit_hash?: string;
  raid_commit_hash?: string;
  narration?: string;
  scores?: Record<string, number>;
  txHash?: string;
}

interface RoundSummary {
  id: string;
  spec: string;
  bounty: string;
  status: string;
  created_at: string;
}

interface AgentMeta {
  id: string;
  model: string;
  live: boolean;
  reason: string;
}

interface AgentCardState {
  id: string;
  model: string;
  section: string;
  score: number;
  status: "idle" | "generating" | "ready" | "attacking" | "hit" | "deflected" | "patching" | "patched" | "cracked" | "failed";
  actionText: string;
  trophy: boolean;
  deflected: boolean;
  fixReportTag: boolean;
  failedReason?: string;
}

interface ActiveBeam {
  kind: "attack" | "deflect" | "help";
  from: string;
  to: string;
}

interface LeagueEntry {
  agentId: string;
  score: number;
  bountyPct: number;
  rank: number;
  ensName: string | null;
  capabilities: string | null;
}

function tierForScore(score: number): { label: "Gold" | "Silver" | "Bronze"; color: string } {
  if (score >= 120) return { label: "Gold", color: "text-amber-400 border-amber-500/40 bg-amber-500/10" };
  if (score >= 100) return { label: "Silver", color: "text-slate-200 border-slate-400/40 bg-slate-400/10" };
  return { label: "Bronze", color: "text-orange-400 border-orange-500/40 bg-orange-500/10" };
}

function groupLabel(type: StreamEvent["type"]): { group: string; icon: string } {
  switch (type) {
    case "generating":
    case "generated":
      return { group: "Build", icon: "⚙️" };
    case "raid_started":
    case "raid_result":
      return { group: "Raids", icon: "⚔️" };
    case "fix_report_sent":
      return { group: "Help / Fix Reports", icon: "📜" };
    case "patch_started":
    case "patch_result":
      return { group: "Patches", icon: "🛡️" };
    case "score_changed":
      return { group: "Scores", icon: "📊" };
    case "agent_failed":
      return { group: "Failures", icon: "⚠️" };
    default:
      return { group: "Round", icon: "🏁" };
  }
}

export default function Dashboard() {
  const [tab, setTab] = useState<"arena" | "league" | "vault">("arena");
  const [spec, setSpec] = useState("");
  const [bounty, setBounty] = useState("0.1 ETH");
  const [roundId, setRoundId] = useState<string | null>(null);
  const [roundsList, setRoundsList] = useState<RoundSummary[]>([]);
  const [isReplay, setIsReplay] = useState(false);
  const [starting, setStarting] = useState(false);
  const [speed, setSpeed] = useState<1 | 2>(1);
  const [error, setError] = useState<string | null>(null);

  const [agentMeta, setAgentMeta] = useState<AgentMeta[]>([]);
  const [cards, setCards] = useState<Record<string, AgentCardState>>({});
  const [beam, setBeam] = useState<ActiveBeam | null>(null);
  const [queue, setQueue] = useState<StreamEvent[]>([]);
  const [playedCount, setPlayedCount] = useState(0);
  const [feed, setFeed] = useState<StreamEvent[]>([]);
  const [showSseLog, setShowSseLog] = useState(false);
  const [league, setLeague] = useState<LeagueEntry[]>([]);

  // Right-side drawer state
  const [drawerActor, setDrawerActor] = useState<string | null>(null);
  const [drawerEvents, setDrawerEvents] = useState<StoredStreamEvent[]>([]);
  const [drawerLoading, setDrawerLoading] = useState(false);

  const playingRef = useRef(false);
  const esRef = useRef<EventSource | null>(null);

  function buildInitialCards(meta: AgentMeta[]): Record<string, AgentCardState> {
    const next: Record<string, AgentCardState> = {};
    for (const a of meta) {
      next[a.id] = {
        id: a.id,
        model: a.model,
        section: "main",
        score: 100,
        status: "idle",
        actionText: a.live ? "Ready" : `Offline (${a.reason})`,
        trophy: false,
        deflected: false,
        fixReportTag: false,
      };
    }
    return next;
  }

  async function loadInitial() {
    try {
      const [sRes, lRes, rRes] = await Promise.all([
        fetch(`${API_URL}/agents/status`),
        fetch(`${API_URL}/league`),
        fetch(`${API_URL}/rounds`),
      ]);
      let meta: AgentMeta[] = [];
      if (sRes.ok) {
        const sData = (await sRes.json()) as { agents: AgentMeta[] };
        meta = sData.agents;
        setAgentMeta(meta);
        setCards((prev) => (Object.keys(prev).length > 0 ? prev : buildInitialCards(meta)));
      }
      if (lRes.ok) {
        const lData = (await lRes.json()) as { league: LeagueEntry[] };
        setLeague(lData.league ?? []);
      }
      if (rRes.ok) {
        const rData = (await rRes.json()) as { rounds: RoundSummary[] };
        setRoundsList(rData.rounds ?? []);
        if (!roundId && rData.rounds && rData.rounds.length > 0) {
          await openStoredRound(rData.rounds[0].id, meta, false);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Backend unreachable");
    }
  }

  useEffect(() => {
    loadInitial();
    return () => {
      esRef.current?.close();
    };
  }, []);

  function applyEvent(ev: StreamEvent) {
    setFeed((prev) => [ev, ...prev].slice(0, 60));

    if (ev.type === "generating") {
      setBeam(null);
      setCards((prev) => ({
        ...prev,
        [ev.agent]: {
          ...(prev[ev.agent] ?? { id: ev.agent, model: "agent", section: ev.section, score: 100, trophy: false, deflected: false, fixReportTag: false }),
          status: "generating",
          actionText: "Generating Solidity...",
        },
      }));
    } else if (ev.type === "generated") {
      setCards((prev) => ({
        ...prev,
        [ev.agent]: {
          ...prev[ev.agent],
          status: "ready",
          actionText: `Generated contract (${ev.code.length} chars)`,
        },
      }));
    } else if (ev.type === "agent_failed") {
      setCards((prev) => ({
        ...prev,
        [ev.agent]: {
          ...(prev[ev.agent] ?? { id: ev.agent, model: "agent", section: ev.section, score: 100, trophy: false, deflected: false, fixReportTag: false }),
          status: "failed",
          failedReason: ev.reason,
          actionText: `Failed: ${ev.reason}`,
        },
      }));
    } else if (ev.type === "raid_started") {
      setBeam({ kind: "attack", from: ev.attacker, to: ev.target });
      setCards((prev) => ({
        ...prev,
        [ev.attacker]: { ...prev[ev.attacker], status: "attacking", trophy: false, actionText: `Attacking ${ev.target}...` },
        [ev.target]: { ...prev[ev.target], deflected: false, actionText: `Under attack by ${ev.attacker}` },
      }));
    } else if (ev.type === "raid_result") {
      if (ev.valid) {
        setBeam({ kind: "attack", from: ev.attacker, to: ev.target });
        setCards((prev) => ({
          ...prev,
          [ev.attacker]: {
            ...prev[ev.attacker],
            status: "ready",
            trophy: true,
            actionText: `Proven exploit on ${ev.target} (${ev.severity})`,
          },
          [ev.target]: {
            ...prev[ev.target],
            status: "hit",
            actionText: ev.narration ?? `Hit by ${ev.attacker}: ${ev.evidence.slice(0, 70)}`,
          },
        }));
      } else {
        setBeam({ kind: "deflect", from: ev.attacker, to: ev.target });
        setCards((prev) => ({
          ...prev,
          [ev.attacker]: { ...prev[ev.attacker], status: "ready", actionText: `Raid on ${ev.target} deflected` },
          [ev.target]: {
            ...prev[ev.target],
            status: "deflected",
            deflected: true,
            actionText: ev.narration ?? `Deflected ${ev.attacker}`,
          },
        }));
      }
    } else if (ev.type === "score_changed") {
      setCards((prev) => ({
        ...prev,
        [ev.agent]: {
          ...prev[ev.agent],
          score: ev.score,
          actionText: `Score ${ev.delta >= 0 ? "+" : ""}${ev.delta} → ${ev.score}`,
        },
      }));
    } else if (ev.type === "fix_report_sent") {
      setBeam({ kind: "help", from: ev.attacker, to: ev.target });
      setCards((prev) => ({
        ...prev,
        [ev.attacker]: { ...prev[ev.attacker], actionText: `Sent fix report to ${ev.target}` },
        [ev.target]: { ...prev[ev.target], fixReportTag: true, actionText: `Received fix report from ${ev.attacker}` },
      }));
    } else if (ev.type === "patch_started") {
      setBeam(null);
      setCards((prev) => ({
        ...prev,
        [ev.agent]: { ...prev[ev.agent], status: "patching", actionText: "Patching vulnerability..." },
      }));
    } else if (ev.type === "patch_result") {
      setCards((prev) => ({
        ...prev,
        [ev.agent]: {
          ...prev[ev.agent],
          status: ev.fixed ? "patched" : "cracked",
          actionText: ev.narration ?? (ev.fixed ? "Patch verified fixed!" : "Patch still vulnerable"),
        },
      }));
    } else if (ev.type === "round_completed") {
      setBeam(null);
      fetch(`${API_URL}/league`)
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (d?.league) setLeague(d.league);
        })
        .catch(() => {});
    }
  }

  // Sequential Event Player: minimum 700ms per event (350ms at 2x)
  useEffect(() => {
    if (playingRef.current) return;
    if (playedCount >= queue.length) return;

    playingRef.current = true;
    const ev = queue[playedCount];
    applyEvent(ev);

    const delay = speed === 2 ? 350 : 700;
    const timer = setTimeout(() => {
      playingRef.current = false;
      setPlayedCount((c) => c + 1);
    }, delay);

    return () => {
      clearTimeout(timer);
      playingRef.current = false;
    };
  }, [queue, playedCount, speed]);

  async function openStoredRound(id: string, metaOverride?: AgentMeta[], replay = false) {
    esRef.current?.close();
    setError(null);
    setRoundId(id);
    setDrawerActor(null);

    try {
      const res = await fetch(`${API_URL}/rounds/${encodeURIComponent(id)}/events`);
      if (!res.ok) throw new Error(`GET /rounds/${id}/events HTTP ${res.status}`);
      const data = (await res.json()) as { streamEvents: StreamEvent[] };
      const events = data.streamEvents ?? [];

      const baseMeta = metaOverride ?? agentMeta;
      setCards(buildInitialCards(baseMeta));
      setBeam(null);
      setFeed([]);

      if (replay) {
        setIsReplay(true);
        setQueue(events);
        setPlayedCount(0);
      } else {
        setIsReplay(false);
        setQueue(events);
        setPlayedCount(events.length);
        for (const ev of events) {
          applyEvent(ev);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load round");
    }
  }

  async function openActorDrawer(actorId: string) {
    if (!roundId) return;
    setDrawerActor(actorId);
    setDrawerLoading(true);
    try {
      const res = await fetch(
        `${API_URL}/rounds/${encodeURIComponent(roundId)}/events?actor=${encodeURIComponent(actorId)}`
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { streamEvents: StoredStreamEvent[] };
      setDrawerEvents(data.streamEvents ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load actor logs");
      setDrawerEvents([]);
    } finally {
      setDrawerLoading(false);
    }
  }

  async function handleStart(e: React.FormEvent) {
    e.preventDefault();
    if (!spec.trim()) return;
    setStarting(true);
    setIsReplay(false);
    setError(null);
    setDrawerActor(null);
    esRef.current?.close();

    try {
      const res = await fetch(`${API_URL}/rounds`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ spec, bounty }),
      });
      if (!res.ok) throw new Error(`POST /rounds HTTP ${res.status}`);
      const data = (await res.json()) as {
        roundId: string;
        agents: Array<{ id: string; model: string }>;
      };

      const initCards: Record<string, AgentCardState> = {};
      for (const a of data.agents) {
        initCards[a.id] = {
          id: a.id,
          model: a.model,
          section: "main",
          score: 100,
          status: "idle",
          actionText: "Queued...",
          trophy: false,
          deflected: false,
          fixReportTag: false,
        };
      }
      setCards(initCards);
      setQueue([]);
      setPlayedCount(0);
      setFeed([]);
      setBeam(null);
      setRoundId(data.roundId);

      // Refresh round selector list
      fetch(`${API_URL}/rounds`)
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (d?.rounds) setRoundsList(d.rounds);
        })
        .catch(() => {});

      const es = new EventSource(`${API_URL}/rounds/${encodeURIComponent(data.roundId)}/stream`);
      esRef.current = es;
      es.onmessage = (msg) => {
        try {
          const parsed = JSON.parse(msg.data) as StreamEvent;
          setQueue((prev) => [...prev, parsed]);
        } catch {
          // ignore malformed frame
        }
      };
      es.onerror = () => {
        es.close();
      };
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to start round");
    } finally {
      setStarting(false);
    }
  }

  const cardList = Object.values(cards);
  const attackerIdx = beam ? cardList.findIndex((c) => c.id === beam.from) : -1;
  const targetIdx = beam ? cardList.findIndex((c) => c.id === beam.to) : -1;
  const totalCards = Math.max(cardList.length, 1);

  const unresolvedFixCount =
    feed.filter((e) => e.type === "raid_result" && e.valid).length -
    feed.filter((e) => e.type === "patch_result" && e.fixed).length;

  // Group drawer events by type category (preserving newest-last order within each group)
  const groupedDrawer: Record<string, { icon: string; items: StoredStreamEvent[] }> = {};
  for (const ev of drawerEvents) {
    const { group, icon } = groupLabel(ev.type);
    if (!groupedDrawer[group]) groupedDrawer[group] = { icon, items: [] };
    groupedDrawer[group].items.push(ev);
  }

  return (
    <main className="min-h-screen bg-zinc-950 text-zinc-100 p-6 font-sans">
      <div className="max-w-5xl mx-auto space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-zinc-800 pb-4">
          <div className="flex items-center gap-3">
            <div>
              <h1 className="text-2xl font-bold tracking-tight">Agentic Warfare</h1>
              <p className="text-xs text-zinc-400">Agents build. Agents attack. Only proven exploits pay.</p>
            </div>
            {isReplay && (
              <span className="px-2.5 py-1 rounded bg-amber-500/20 border border-amber-500/50 text-amber-300 text-xs font-bold tracking-wider">
                REPLAY
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <select
              value={roundId ?? ""}
              onChange={(e) => {
                if (e.target.value) openStoredRound(e.target.value, undefined, false);
              }}
              className="bg-zinc-900 border border-zinc-800 rounded px-2.5 py-1.5 text-xs font-mono max-w-[200px]"
            >
              <option value="">Select past round...</option>
              {roundsList.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.id} ({r.status})
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={!roundId}
              onClick={() => roundId && openStoredRound(roundId, undefined, true)}
              className="px-2.5 py-1.5 rounded bg-amber-600/20 border border-amber-500/40 text-amber-300 hover:bg-amber-600/30 disabled:opacity-40 font-medium"
            >
              Replay round
            </button>
            {roundId && (
              <a
                href={`${API_URL}/rounds/${encodeURIComponent(roundId)}/download`}
                className="px-2.5 py-1.5 rounded bg-emerald-600/20 border border-emerald-500/40 text-emerald-300 hover:bg-emerald-600/30 font-medium"
              >
                Download final build
              </a>
            )}
            <span className="px-2.5 py-1.5 rounded bg-zinc-900 border border-zinc-800 font-mono">
              now playing {Math.min(playedCount, queue.length)} of {queue.length}
            </span>
            <button
              type="button"
              onClick={() => setSpeed((s) => (s === 1 ? 2 : 1))}
              className="px-2.5 py-1.5 rounded bg-zinc-800 hover:bg-zinc-700 font-mono"
            >
              {speed}x
            </button>
          </div>
        </header>

        {/* Top: Prompt + Bounty + Start */}
        <form onSubmit={handleStart} className="bg-zinc-900 border border-zinc-800 rounded-lg p-4 space-y-3">
          <textarea
            rows={2}
            value={spec}
            onChange={(e) => setSpec(e.target.value)}
            placeholder="Describe what you want built"
            className="w-full bg-zinc-950 border border-zinc-800 rounded px-3 py-2 text-sm focus:outline-none focus:border-emerald-500"
          />
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <label className="text-xs text-zinc-400">Bounty</label>
              <input
                value={bounty}
                onChange={(e) => setBounty(e.target.value)}
                className="w-28 bg-zinc-950 border border-zinc-800 rounded px-3 py-1.5 text-sm focus:outline-none focus:border-emerald-500"
              />
              {roundId && <span className="text-xs font-mono text-zinc-500">{roundId}</span>}
            </div>
            <button
              type="submit"
              disabled={starting || !spec.trim()}
              className="bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 transition-colors px-5 py-2 rounded text-sm font-semibold"
            >
              {starting ? "Starting..." : "Start"}
            </button>
          </div>
        </form>

        <nav className="flex gap-2">
          {(["arena", "league", "vault"] as const).map((t) => (
            <button
              key={t}
              onClick={() => setTab(t)}
              className={`px-4 py-1.5 rounded text-sm font-medium capitalize transition-colors ${
                tab === t ? "bg-emerald-600 text-white" : "bg-zinc-900 text-zinc-400 hover:text-zinc-200"
              }`}
            >
              {t}
            </button>
          ))}
        </nav>

        {error && (
          <div className="border border-red-500/40 bg-red-500/10 text-red-300 px-4 py-3 rounded text-sm">
            API Error (no mock fallback): {error}
          </div>
        )}

        {tab === "arena" && (
          <section className="space-y-6">
            {/* Section Arena */}
            <div className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-5 relative">
              <div className="flex items-center justify-between mb-4">
                <div className="text-xs uppercase tracking-wider text-zinc-400">Section: main</div>
                <div className="text-[11px] text-zinc-500">Click any agent card or animation beam to inspect stored logs</div>
              </div>

              {/* SVG Projectile / Help Beam Overlay (clickable) */}
              {beam && attackerIdx >= 0 && targetIdx >= 0 && (
                <svg
                  viewBox="0 0 100 28"
                  preserveAspectRatio="none"
                  onClick={() => openActorDrawer(beam.from)}
                  className="w-full h-10 mb-2 overflow-visible cursor-pointer"
                >
                  <title>Click to view {beam.from} logs</title>
                  {(() => {
                    const x1 = ((attackerIdx + 0.5) / totalCards) * 100;
                    const x2 = ((targetIdx + 0.5) / totalCards) * 100;
                    const midX = (x1 + x2) / 2;
                    const d = `M ${x1} 22 Q ${midX} 2 ${x2} 22`;
                    if (beam.kind === "help") {
                      return (
                        <g>
                          <path d={d} fill="none" stroke="#10b981" strokeWidth="1.2" className="anim-dash" />
                          <text x={midX} y="10" textAnchor="middle" fontSize="6" fill="#34d399">
                            📜 fix report
                          </text>
                        </g>
                      );
                    }
                    if (beam.kind === "deflect") {
                      return (
                        <g>
                          <path d={d} fill="none" stroke="#71717a" strokeWidth="1.2" strokeDasharray="3 3" />
                          <circle r="1.8" fill="#a1a1aa">
                            <animateMotion dur="0.55s" repeatCount="1" path={d} />
                          </circle>
                          <text x={x2} y="14" textAnchor="middle" fontSize="5" fill="#d4d4d8">
                            🛡️ deflected
                          </text>
                        </g>
                      );
                    }
                    return (
                      <g>
                        <path d={d} fill="none" stroke="#ef4444" strokeWidth="1.4" />
                        <circle r="2" fill="#f87171">
                          <animateMotion dur="0.55s" repeatCount="1" path={d} />
                        </circle>
                      </g>
                    );
                  })()}
                </svg>
              )}

              {/* Agent Cards Row */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                {cardList.map((c) => {
                  const hpPct = Math.max(0, Math.min(100, Math.round((c.score / 150) * 100)));
                  const cardAnim =
                    c.status === "hit"
                      ? "anim-shake-red"
                      : c.status === "patching"
                        ? "anim-shield-blue"
                        : c.status === "patched"
                          ? "anim-shield-green"
                          : c.status === "cracked"
                            ? "anim-shield-crack"
                            : c.status === "generating"
                              ? "animate-pulse border-emerald-500/50"
                              : c.status === "failed"
                                ? "opacity-50 grayscale border-zinc-700"
                                : "border-zinc-800 hover:border-zinc-600";

                  return (
                    <div key={c.id} className="space-y-1.5">
                      <button
                        type="button"
                        onClick={() => openActorDrawer(c.id)}
                        className={`w-full text-left bg-zinc-950 border rounded-lg p-4 transition-all duration-300 relative cursor-pointer ${cardAnim}`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="font-semibold text-sm flex items-center gap-1.5">
                              {c.id}
                              {c.trophy && <span className="anim-trophy inline-block text-amber-400">🏆</span>}
                            </div>
                            <span className="inline-block mt-1 text-[11px] px-2 py-0.5 rounded bg-zinc-900 border border-zinc-800 text-zinc-400 font-mono">
                              {c.model}
                            </span>
                          </div>
                          <span className="text-[11px] uppercase px-2 py-0.5 rounded bg-zinc-900 text-zinc-300">
                            {c.status}
                          </span>
                        </div>

                        {/* HP / Score Bar */}
                        <div className="mt-4 space-y-1">
                          <div className="flex justify-between text-xs font-mono">
                            <span className="text-zinc-400">HP / Score</span>
                            <span>{c.score}</span>
                          </div>
                          <div className="h-2.5 bg-zinc-800 rounded overflow-hidden">
                            <div
                              className={`h-full transition-all duration-500 ${
                                c.status === "hit" ? "bg-red-500" : "bg-emerald-500"
                              }`}
                              style={{ width: `${hpPct}%` }}
                            />
                          </div>
                        </div>

                        {/* Status Tags */}
                        <div className="mt-3 flex flex-wrap gap-1.5 min-h-[22px]">
                          {c.status === "generating" && (
                            <span className="inline-flex items-center gap-1 text-[11px] text-emerald-400">
                              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 dot-1" />
                              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 dot-2" />
                              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 dot-3" />
                            </span>
                          )}
                          {c.deflected && (
                            <span className="text-[11px] px-2 py-0.5 rounded bg-zinc-800 text-zinc-300">deflected</span>
                          )}
                          {c.fixReportTag && (
                            <span className="text-[11px] px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300">
                              fix report
                            </span>
                          )}
                        </div>
                      </button>

                      {/* Current action text under card */}
                      <p className="text-xs text-zinc-400 px-1 truncate" title={c.actionText}>
                        {c.actionText}
                      </p>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Collapsible Live / Replayed SSE Event Log (hidden until clicked) */}
            <div className="bg-zinc-900 border border-zinc-800 rounded-lg p-3 space-y-2">
              <button
                type="button"
                onClick={() => setShowSseLog((v) => !v)}
                className="w-full flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-zinc-400 hover:text-zinc-200"
              >
                <span>
                  {isReplay ? "Replay Event Stream" : "SSE Stream Log"} ({feed.length})
                </span>
                <span className="font-mono text-[11px]">{showSseLog ? "Hide ▲" : "Show ▼"}</span>
              </button>
              {showSseLog && (
                feed.length === 0 ? (
                  <p className="text-xs text-zinc-500 pt-1">Enter a prompt and click Start, or select a past round.</p>
                ) : (
                  <ul className="space-y-2 max-h-64 overflow-y-auto text-xs font-mono pt-2 border-t border-zinc-800">
                    {feed.map((ev, i) => {
                      const actor =
                        "agent" in ev ? ev.agent : "attacker" in ev ? ev.attacker : null;
                      const narration = "narration" in ev ? ev.narration : undefined;
                      return (
                        <li key={i} className="border-b border-zinc-800/60 pb-1.5 text-zinc-300">
                          <button
                            type="button"
                            onClick={() => actor && openActorDrawer(actor)}
                            className="text-left hover:text-white w-full space-y-0.5"
                          >
                            {narration && <div className="font-sans text-emerald-300">{narration}</div>}
                            <div className="text-zinc-500">
                              <span className="text-emerald-400">[{ev.type}]</span> {JSON.stringify(ev).slice(0, 140)}
                            </div>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )
              )}
            </div>
          </section>
        )}

        {tab === "league" && (
          <section className="bg-zinc-900 border border-zinc-800 rounded-lg p-4 space-y-3">
            <h2 className="text-sm font-semibold uppercase tracking-wider text-zinc-400">League Standings</h2>
            {league.length === 0 ? (
              <p className="text-sm text-zinc-500">No agents in league.</p>
            ) : (
              <div className="divide-y divide-zinc-800">
                {league.map((a) => {
                  const tier = tierForScore(a.score);
                  return (
                    <div key={a.agentId} className="py-3 flex items-center justify-between text-sm">
                      <div>
                        <span className="font-mono text-zinc-500 mr-3">#{a.rank}</span>
                        <span className="font-medium">{a.ensName ?? a.agentId}</span>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className={`text-xs px-2 py-0.5 rounded border ${tier.color}`}>{tier.label}</span>
                        <span className="font-mono">{a.score} pts ({a.bountyPct}%)</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {tab === "vault" && (
          <section className="bg-zinc-900 border border-zinc-800 rounded-lg p-4 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold uppercase tracking-wider text-zinc-400">Bloxchain Vault</h2>
              <span
                className={`text-xs px-2.5 py-1 rounded font-medium ${
                  unresolvedFixCount > 0 ? "bg-amber-500/20 text-amber-300" : "bg-emerald-500/20 text-emerald-300"
                }`}
              >
                {unresolvedFixCount > 0 ? `HELD (${unresolvedFixCount} unresolved)` : "RELEASED"}
              </span>
            </div>
            {league.map((a) => (
              <div key={a.agentId} className="flex justify-between text-sm border-b border-zinc-800 pb-2">
                <span>{a.ensName ?? a.agentId}</span>
                <span className="font-mono">{a.bountyPct}%</span>
              </div>
            ))}
          </section>
        )}
      </div>

      {/* Right-side Stored-Log Drawer */}
      {drawerActor && (
        <aside className="fixed right-0 top-0 h-full w-full max-w-md bg-zinc-950 border-l border-zinc-800 shadow-2xl z-50 flex flex-col">
          <div className="p-4 border-b border-zinc-800 flex items-center justify-between">
            <div>
              <h3 className="font-bold text-sm">{drawerActor} — Stored Logs</h3>
              <p className="text-[11px] font-mono text-zinc-500">{roundId}</p>
            </div>
            <button
              type="button"
              onClick={() => setDrawerActor(null)}
              className="px-2.5 py-1 rounded bg-zinc-900 hover:bg-zinc-800 text-xs"
            >
              Close
            </button>
          </div>
          <div className="flex-1 overflow-y-auto p-4 space-y-5">
            {drawerLoading ? (
              <p className="text-xs text-zinc-400">Loading stored events...</p>
            ) : drawerEvents.length === 0 ? (
              <p className="text-xs text-zinc-500">No stored events for {drawerActor} in this round.</p>
            ) : (
              Object.entries(groupedDrawer).map(([group, { icon, items }]) => (
                <div key={group} className="space-y-2">
                  <div className="text-xs font-semibold uppercase tracking-wider text-zinc-400 flex items-center gap-1.5">
                    <span>{icon}</span>
                    <span>{group} ({items.length})</span>
                  </div>
                  <div className="space-y-2">
                    {items.map((ev) => (
                      <div key={ev.id} className="bg-zinc-900 border border-zinc-800 rounded p-2.5 text-xs space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-emerald-400">{ev.type}</span>
                          <div className="flex items-center gap-2">
                            {ev.commit_hash && (
                              <span className="text-[10px] font-mono text-zinc-400 bg-zinc-950 px-1.5 py-0.5 rounded">
                                {ev.commit_hash.slice(0, 7)}
                              </span>
                            )}
                            {ev.txHash && (
                              <a
                                href={`${EXPLORER_TX_BASE}${ev.txHash}`}
                                target="_blank"
                                rel="noreferrer"
                                className="text-blue-400 underline font-mono"
                              >
                                tx ↗
                              </a>
                            )}
                          </div>
                        </div>

                        {ev.narration && (
                          <p className="text-zinc-100 bg-zinc-950/70 border border-zinc-800 rounded p-2 text-xs leading-relaxed">
                            {ev.narration}
                          </p>
                        )}
                        {(ev.type === "raid_started" || ev.type === "raid_result") && (
                          <div className="text-zinc-300">
                            {ev.attacker} → {ev.target}
                            {ev.type === "raid_result" && (
                              <details className="mt-1">
                                <summary className="cursor-pointer text-zinc-400">
                                  {ev.valid ? `VALID (${ev.severity ?? "high"})` : "DEFLECTED"} — expand evidence
                                </summary>
                                <pre className="mt-1 bg-zinc-950 p-2 rounded text-[11px] overflow-x-auto whitespace-pre-wrap">
                                  {ev.evidence}
                                </pre>
                              </details>
                            )}
                          </div>
                        )}

                        {ev.type === "fix_report_sent" && (
                          <div className="text-emerald-300">
                            <div>
                              {ev.attacker} → {ev.target}
                            </div>
                            <pre className="mt-1 bg-zinc-950 p-2 rounded text-[11px] text-zinc-300 whitespace-pre-wrap">
                              {ev.fixReport}
                            </pre>
                          </div>
                        )}

                        {ev.type === "patch_result" && (
                          <div className="text-zinc-300 space-y-1">
                            <div>
                              Outcome:{" "}
                              <span className={ev.fixed ? "text-emerald-400 font-semibold" : "text-amber-400"}>
                                {ev.fixed ? "fixed" : "still_vulnerable"}
                              </span>
                            </div>
                            {ev.diffSummary && <div className="text-zinc-400 font-mono">Diff: {ev.diffSummary}</div>}
                            <pre className="bg-zinc-950 p-2 rounded text-[11px] whitespace-pre-wrap">{ev.evidence}</pre>
                          </div>
                        )}

                        {ev.type === "score_changed" && (
                          <div className="font-mono text-zinc-200">
                            {ev.delta !== undefined && ev.delta >= 0 ? `+${ev.delta}` : ev.delta} → {ev.score} pts
                          </div>
                        )}

                        {ev.type === "agent_failed" && (
                          <div className="text-red-300">{ev.reason}</div>
                        )}

                        {ev.type === "generated" && ev.code && (
                          <details>
                            <summary className="cursor-pointer text-zinc-400">
                              Solidity ({ev.code.length} chars)
                            </summary>
                            <pre className="mt-1 bg-zinc-950 p-2 rounded text-[11px] overflow-x-auto max-h-40">
                              {ev.code}
                            </pre>
                          </details>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              ))
            )}
          </div>
        </aside>
      )}
    </main>
  );
}
