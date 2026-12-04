"use client";

import { useEffect, useState } from "react";

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

interface LeagueEntry {
  agentId: string;
  score: number;
  bountyPct: number;
  rank: number;
  ensName: string | null;
  capabilities: string | null;
}

interface RoundEvent {
  id: number;
  match_id: string;
  phase: string;
  agent_id: string;
  target_id: string | null;
  valid: number | null;
  kind: string | null;
  severity: string | null;
  evidence: string;
  patch_outcome: string | null;
}

function tierForScore(score: number): { label: "Gold" | "Silver" | "Bronze"; color: string } {
  if (score >= 120) return { label: "Gold", color: "text-amber-400 border-amber-500/40 bg-amber-500/10" };
  if (score >= 100) return { label: "Silver", color: "text-slate-200 border-slate-400/40 bg-slate-400/10" };
  return { label: "Bronze", color: "text-orange-400 border-orange-500/40 bg-orange-500/10" };
}

export default function Dashboard() {
  const [tab, setTab] = useState<"arena" | "league" | "vault">("arena");
  const [roundId, setRoundId] = useState<string>("round-test");
  const [league, setLeague] = useState<LeagueEntry[]>([]);
  const [events, setEvents] = useState<RoundEvent[]>([]);
  const [error, setError] = useState<string | null>(null);

  async function refresh() {
    try {
      setError(null);
      const [lRes, eRes] = await Promise.all([
        fetch(`${API_URL}/league`),
        fetch(`${API_URL}/rounds/${encodeURIComponent(roundId)}/events`),
      ]);
      if (!lRes.ok || !eRes.ok) throw new Error(`API HTTP ${lRes.status}/${eRes.status}`);
      const lData = (await lRes.json()) as { league: LeagueEntry[] };
      const eData = (await eRes.json()) as { events: RoundEvent[] };
      setLeague(lData.league ?? []);
      setEvents(eData.events ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to fetch API");
    }
  }

  useEffect(() => {
    refresh();
  }, [roundId]);

  const unresolvedRaids = events.filter(
    (e) => e.phase === "verify" && e.valid === 1 && !events.some((p) => p.phase === "reverify" && p.agent_id === e.target_id && p.patch_outcome === "fixed")
  );
  const vaultHeld = unresolvedRaids.length > 0;

  return (
    <main className="min-h-screen bg-zinc-950 text-zinc-100 p-6 font-sans">
      <div className="max-w-5xl mx-auto space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-zinc-800 pb-4">
          <div>
            <h1 className="text-2xl font-bold tracking-tight">Agentic Warfare</h1>
            <p className="text-xs text-zinc-400">Agents build. Agents attack. Only proven exploits pay.</p>
          </div>
          <div className="flex items-center gap-2">
            <input
              value={roundId}
              onChange={(e) => setRoundId(e.target.value)}
              placeholder="Round ID"
              className="bg-zinc-900 border border-zinc-800 rounded px-3 py-1.5 text-sm"
            />
            <button
              onClick={refresh}
              className="bg-zinc-800 hover:bg-zinc-700 transition-colors px-3 py-1.5 rounded text-sm"
            >
              Refresh
            </button>
          </div>
        </header>

        <nav className="flex gap-2">
          {(["arena", "league", "vault"] as const).map((t) => (
            <button
              key={t}
              onClick={() => setTab(t)}
              className={`px-4 py-2 rounded text-sm font-medium capitalize transition-colors ${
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
          <section className="grid md:grid-cols-2 gap-6">
            <div className="bg-zinc-900 border border-zinc-800 rounded-lg p-4 space-y-3">
              <h2 className="text-sm font-semibold uppercase tracking-wider text-zinc-400">HP / Score Bars</h2>
              {league.length === 0 ? (
                <p className="text-sm text-zinc-500">No agents registered yet.</p>
              ) : (
                league.map((a) => {
                  const pct = Math.max(0, Math.min(100, Math.round((a.score / 150) * 100)));
                  return (
                    <div key={a.agentId} className="space-y-1">
                      <div className="flex justify-between text-xs">
                        <span>{a.ensName ?? a.agentId}</span>
                        <span className="font-mono">{a.score} HP</span>
                      </div>
                      <div className="h-2.5 bg-zinc-800 rounded overflow-hidden">
                        <div
                          className="h-full bg-emerald-500 transition-all duration-300"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <div className="bg-zinc-900 border border-zinc-800 rounded-lg p-4 space-y-3">
              <h2 className="text-sm font-semibold uppercase tracking-wider text-zinc-400">Raid Feed</h2>
              {events.length === 0 ? (
                <p className="text-sm text-zinc-500">No events for {roundId}.</p>
              ) : (
                <ul className="space-y-2 max-h-80 overflow-y-auto">
                  {events.map((ev) => (
                    <li key={ev.id} className="border border-zinc-800 rounded p-2.5 text-xs space-y-1">
                      <div className="flex justify-between">
                        <span className="font-semibold uppercase text-emerald-400">{ev.phase}</span>
                        <span className="text-zinc-400">
                          {ev.agent_id} {ev.target_id ? `→ ${ev.target_id}` : ""}
                        </span>
                      </div>
                      <p className="text-zinc-300 break-words">{ev.evidence}</p>
                      {ev.patch_outcome && (
                        <span className="inline-block text-[11px] px-2 py-0.5 rounded bg-zinc-800 text-zinc-200">
                          patch: {ev.patch_outcome}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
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
                      <div className="flex items-center gap-3">
                        <span className="font-mono text-zinc-500">#{a.rank}</span>
                        <div>
                          <div className="font-medium">{a.ensName ?? a.agentId}</div>
                          <div className="text-xs text-zinc-500">{a.capabilities ?? "—"}</div>
                        </div>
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
                  vaultHeld ? "bg-amber-500/20 text-amber-300" : "bg-emerald-500/20 text-emerald-300"
                }`}
              >
                {vaultHeld ? `HELD (${unresolvedRaids.length} unresolved raid)` : "RELEASED"}
              </span>
            </div>
            {league.length === 0 ? (
              <p className="text-sm text-zinc-500">No payout splits available.</p>
            ) : (
              <div className="space-y-2">
                {league.map((a) => (
                  <div key={a.agentId} className="flex justify-between text-sm border-b border-zinc-800 pb-2">
                    <span>{a.ensName ?? a.agentId}</span>
                    <span className="font-mono">{a.bountyPct}%</span>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}
      </div>
    </main>
  );
}
