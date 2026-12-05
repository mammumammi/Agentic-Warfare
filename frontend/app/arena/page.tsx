"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import gsap from "gsap";
import { Flip } from "gsap/Flip";
import { useGSAP } from "@gsap/react";
import {
  computeBasePositions,
  computeTerritories,
  type BaseState,
  type StreamEvent,
} from "../warMapHelpers";
import { humanize, type HumanizedEvent, type HumanTone } from "../../src/humanize/humanize";
import { ArcadeCursor, useLiteMode, useReducedMotion } from "../components/ArcadeChrome";
import { playArcadeSfx } from "../components/arcadeSfx";

gsap.registerPlugin(Flip, useGSAP);

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";
const PARTICLE_POOL_SIZE = 20;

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

interface LeagueEntry {
  agentId: string;
  score: number;
  bountyPct: number;
  rank: number;
  ensName: string | null;
}

interface LogEntry {
  id: number;
  side: "attack" | "defense";
  human: HumanizedEvent;
  actors: string[];
  ev: StreamEvent;
}

type PhaseLabel = "Idle" | "Building" | "Raiding" | "Patching" | "Merging" | "Payout";

const TONE_CLASSES: Record<HumanTone, string> = {
  attack: "border-[#FF3B30] bg-[#FF3B30]/10",
  defense: "border-[#29C5F6] bg-[#29C5F6]/10",
  help: "border-[#3DDC97] bg-[#3DDC97]/15",
  system: "border-[#14110F] bg-[#F6F5F0]",
};

const COAT_COLORS = ["#FF3B30", "#29C5F6", "#FFD60A", "#3DDC97", "#8B5CF6"];

export default function WarRoomArena() {
  const reducedMotion = useReducedMotion();
  const [lite, setLite] = useLiteMode();
  const [sfxOn, setSfxOn] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [phaseBanner, setPhaseBanner] = useState<string | null>(null);

  const [tab, setTab] = useState<"arena" | "league" | "vault">("arena");
  const [spec, setSpec] = useState("");
  const [bounty, setBounty] = useState("0.1 ETH");
  const [roundId, setRoundId] = useState<string | null>(null);
  const [activePrompt, setActivePrompt] = useState("");
  const [activeBounty, setActiveBounty] = useState("");
  const [roundsList, setRoundsList] = useState<RoundSummary[]>([]);
  const [isReplay, setIsReplay] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Playback controls
  const [queue, setQueue] = useState<StreamEvent[]>([]);
  const [playedCount, setPlayedCount] = useState(0);
  const [speed, setSpeed] = useState<1 | 2 | 4>(1);
  const [paused, setPaused] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [phase, setPhase] = useState<PhaseLabel>("Idle");
  const [roundRunning, setRoundRunning] = useState(false);

  // Map state
  const [agentMeta, setAgentMeta] = useState<AgentMeta[]>([]);
  const [bases, setBases] = useState<Record<string, BaseState>>({});
  const [sections, setSections] = useState<string[]>(["main"]);
  const [selectedBaseId, setSelectedBaseId] = useState<string | null>(null);
  const [speechBubbles, setSpeechBubbles] = useState<Record<string, string>>({});
  const [activeLine, setActiveLine] = useState<{ x1: number; y1: number; x2: number; y2: number; color: string; dashed?: boolean } | null>(null);
  const [castleState, setCastleState] = useState<"idle" | "built" | "smoke">("idle");
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [league, setLeague] = useState<LeagueEntry[]>([]);

  // Pan & Zoom state
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const dragRef = useRef<{ dragging: boolean; x: number; y: number }>({ dragging: false, x: 0, y: 0 });

  // Collapsible war panels & log detail state
  const [showAttackPanel, setShowAttackPanel] = useState(true);
  const [showDefensePanel, setShowDefensePanel] = useState(true);
  const [expandedLogId, setExpandedLogId] = useState<number | null>(null);
  const [detailMode, setDetailMode] = useState<"plain" | "technical">("plain");
  const [aiExplanations, setAiExplanations] = useState<Record<string, string>>({});
  const [aiLoadingKey, setAiLoadingKey] = useState<string | null>(null);

  // GSAP refs (direct coordinate tweens — zero DOM alignment race)
  const mapWrapRef = useRef<HTMLDivElement | null>(null);
  const bannerRef = useRef<HTMLDivElement | null>(null);
  const squadRef = useRef<SVGGElement | null>(null);
  const messengerRef = useRef<SVGGElement | null>(null);
  const coinRef = useRef<SVGGElement | null>(null);
  const particleRefs = useRef<Array<SVGCircleElement | null>>([]);
  const leaderboardRef = useRef<HTMLDivElement | null>(null);
  const flipStateRef = useRef<Flip.FlipState | null>(null);

  const activeTlRef = useRef<gsap.core.Timeline | null>(null);
  const esRef = useRef<EventSource | null>(null);
  const playingRef = useRef(false);
  const pausedRef = useRef(false);
  const speedRef = useRef<1 | 2 | 4>(1);
  pausedRef.current = paused;
  speedRef.current = speed;

  function showToast(msg: string) {
    setToast(msg);
    setTimeout(() => setToast((t) => (t === msg ? null : t)), 2600);
  }

  function triggerPhaseBanner(label: string) {
    setPhaseBanner(label);
    playArcadeSfx("phase", sfxOn);
    if (reducedMotion || lite || !bannerRef.current) return;
    gsap.killTweensOf(bannerRef.current);
    gsap.fromTo(
      bannerRef.current,
      { xPercent: -100, opacity: 0 },
      {
        xPercent: 0,
        opacity: 1,
        duration: 0.5,
        ease: "power3.out",
        onComplete: () => {
          if (bannerRef.current) {
            gsap.to(bannerRef.current, { opacity: 0, delay: 0.45, duration: 0.25 });
          }
        },
      }
    );
  }

  function burstParticles(cx: number, cy: number, color: string) {
    if (reducedMotion || lite) return;
    const nodes = particleRefs.current.filter(Boolean) as SVGCircleElement[];
    nodes.slice(0, PARTICLE_POOL_SIZE).forEach((el, i) => {
      const angle = (i / PARTICLE_POOL_SIZE) * Math.PI * 2;
      const dist = 18 + (i % 3) * 11;
      el.setAttribute("fill", color);
      gsap.killTweensOf(el);
      gsap.fromTo(
        el,
        { attr: { cx, cy }, scale: 1, opacity: 1 },
        {
          attr: { cx: cx + Math.cos(angle) * dist, cy: cy + Math.sin(angle) * dist },
          scale: 0.2,
          opacity: 0,
          duration: 0.45,
          ease: "power2.out",
        }
      );
    });
  }

  function initBasesFromMeta(meta: AgentMeta[], sectionList: string[]): Record<string, BaseState> {
    const out: Record<string, BaseState> = {};
    const firstSec = sectionList[0] ?? "main";
    for (const a of meta) {
      out[a.id] = {
        id: a.id,
        model: a.model,
        owner: `owner-${a.id.split("-")[0]}`,
        section: firstSec,
        score: 100,
        cracks: 0,
        trophies: 0,
        status: "idle",
        shield: "none",
        helpReceived: false,
        lastAction: a.live ? "Ready" : `Offline`,
      };
    }
    return out;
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
        meta = sData.agents ?? [];
        setAgentMeta(meta);
        setBases((prev) => (Object.keys(prev).length > 0 ? prev : initBasesFromMeta(meta, ["main"])));
      }
      if (lRes.ok) {
        const lData = (await lRes.json()) as { league: LeagueEntry[] };
        setLeague(lData.league ?? []);
      }
      if (rRes.ok) {
        const rData = (await rRes.json()) as { rounds: RoundSummary[] };
        const rounds = rData.rounds ?? [];
        setRoundsList(rounds);

        const params = new URLSearchParams(window.location.search);
        if (params.get("replay") === "latest" && rounds.length > 0) {
          await openRound(rounds[0].id, true, meta);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Backend unreachable");
    }
  }

  useEffect(() => {
    delete (window as unknown as Record<string, unknown>).__LENIS__;
    loadInitial();
    return () => {
      esRef.current?.close();
      activeTlRef.current?.kill();
    };
  }, []);

  useEffect(() => {
    const onVis = () => {
      if (document.hidden) activeTlRef.current?.pause();
      else if (!pausedRef.current) activeTlRef.current?.resume();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);

  useEffect(() => {
    const tl = activeTlRef.current;
    if (!tl) return;
    tl.timeScale(speed);
    if (paused) tl.pause();
    else tl.resume();
  }, [speed, paused]);

  useEffect(() => {
    if (!roundRunning || paused) return;
    const t = setInterval(() => setElapsedSec((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [roundRunning, paused]);

  const territories = useMemo(() => computeTerritories(sections), [sections]);
  const baseList = useMemo(() => Object.values(bases), [bases]);
  const positions = useMemo(() => computeBasePositions(baseList, territories), [baseList, territories]);
  const rankedBases = useMemo(() => [...baseList].sort((a, b) => b.score - a.score), [baseList]);
  const rankMap = useMemo(() => {
    const m: Record<string, number> = {};
    rankedBases.forEach((b, i) => (m[b.id] = i + 1));
    return m;
  }, [rankedBases]);

  useGSAP(
    () => {
      if (reducedMotion || lite || !flipStateRef.current) return;
      Flip.from(flipStateRef.current, { duration: 0.35, ease: "power2.out" });
      flipStateRef.current = null;
    },
    { scope: leaderboardRef, dependencies: [rankedBases.map((b) => b.id).join(",")] }
  );

  function captureLeaderboardFlip() {
    if (leaderboardRef.current && !reducedMotion && !lite) {
      const items = leaderboardRef.current.querySelectorAll(".lb-chip");
      if (items.length > 0) flipStateRef.current = Flip.getState(items);
    }
  }

  function applyEventState(ev: StreamEvent, idx: number) {
    const sectionId = "section" in ev && ev.section ? ev.section : "main";
    const human = humanize(ev, { sections: { [sectionId]: sectionId } });
    setSections((prev) => (prev.includes(sectionId) ? prev : [...prev, sectionId]));

    if (ev.type === "raid_started" || ev.type === "raid_result") {
      setLogs((prev) =>
        prev.some((x) => x.id === idx && x.side === "attack")
          ? prev
          : [{ id: idx, side: "attack", human, actors: [ev.attacker, ev.target], ev }, ...prev]
      );
    }
    if (
      ev.type === "raid_result" ||
      ev.type === "fix_report_sent" ||
      ev.type === "patch_started" ||
      ev.type === "patch_result"
    ) {
      const actors =
        ev.type === "raid_result" || ev.type === "fix_report_sent" ? [ev.target, ev.attacker] : [ev.agent];
      setLogs((prev) =>
        prev.some((x) => x.id === idx && x.side === "defense")
          ? prev
          : [{ id: idx, side: "defense", human, actors, ev }, ...prev]
      );
    }

    if (ev.type === "generating") {
      setPhase("Building");
      setSpeechBubbles((p) => ({ ...p, [ev.agent]: "drafting code..." }));
      setBases((prev) => ({
        ...prev,
        [ev.agent]: {
          ...(prev[ev.agent] ?? {
            id: ev.agent,
            model: "agent",
            owner: `owner-${ev.agent}`,
            section: sectionId,
            score: 100,
            cracks: 0,
            trophies: 0,
            shield: "none",
            helpReceived: false,
          }),
          section: sectionId,
          status: "generating",
          lastAction: "Drafting Solidity",
        },
      }));
    } else if (ev.type === "generated" || ev.type === "code_submitted") {
      setSpeechBubbles((p) => ({ ...p, [ev.agent]: "code locked!" }));
      setBases((prev) => ({
        ...prev,
        [ev.agent]: { ...prev[ev.agent], status: "ready", lastAction: "Built" },
      }));
    } else if (ev.type === "agent_failed") {
      setSpeechBubbles((p) => ({ ...p, [ev.agent]: "offline!" }));
      setBases((prev) => ({
        ...prev,
        [ev.agent]: {
          ...(prev[ev.agent] ?? {
            id: ev.agent,
            model: "agent",
            owner: `owner-${ev.agent}`,
            section: sectionId,
            score: 100,
            cracks: 0,
            trophies: 0,
            shield: "none",
            helpReceived: false,
          }),
          status: "failed",
          failedReason: ev.reason,
          lastAction: ev.reason,
        },
      }));
    } else if (ev.type === "raid_started") {
      if (phase !== "Raiding") {
        setPhase("Raiding");
        triggerPhaseBanner("RAID PHASE!");
      }
      setSpeechBubbles((p) => ({ ...p, [ev.attacker]: `checking ${ev.target.split("-")[0]}...`, [ev.target]: "uh oh..." }));
      setBases((prev) => ({
        ...prev,
        [ev.attacker]: { ...prev[ev.attacker], status: "attacking", floatText: undefined },
        [ev.target]: { ...prev[ev.target] },
      }));
    } else if (ev.type === "raid_result") {
      captureLeaderboardFlip();
      if (ev.valid) {
        playArcadeSfx("hit", sfxOn);
        showToast(`${ev.attacker} found an exploit in ${ev.target}!`);
        setSpeechBubbles((p) => ({ ...p, [ev.attacker]: "gotcha!", [ev.target]: "wait, what?!" }));
        setBases((prev) => ({
          ...prev,
          [ev.attacker]: {
            ...prev[ev.attacker],
            status: "ready",
            trophies: (prev[ev.attacker]?.trophies ?? 0) + 12,
            floatText: "+12",
          },
          [ev.target]: {
            ...prev[ev.target],
            status: "hit",
            cracks: (prev[ev.target]?.cracks ?? 0) + 1,
            floatText: "HIT!",
          },
        }));
      } else {
        playArcadeSfx("deflect", sfxOn);
        setSpeechBubbles((p) => ({ ...p, [ev.attacker]: "held up!", [ev.target]: "fine." }));
        setBases((prev) => ({
          ...prev,
          [ev.attacker]: { ...prev[ev.attacker], status: "ready" },
          [ev.target]: { ...prev[ev.target], status: "deflected" },
        }));
      }
    } else if (ev.type === "score_changed") {
      captureLeaderboardFlip();
      setBases((prev) => ({
        ...prev,
        [ev.agent]: {
          ...prev[ev.agent],
          score: ev.score,
          floatText: `${ev.delta >= 0 ? "+" : ""}${ev.delta} HP`,
        },
      }));
    } else if (ev.type === "fix_report_sent") {
      playArcadeSfx("help", sfxOn);
      setSpeechBubbles((p) => ({ ...p, [ev.attacker]: "sent fix!", [ev.target]: "thanks!" }));
      setBases((prev) => ({
        ...prev,
        [ev.target]: { ...prev[ev.target], helpReceived: true },
      }));
    } else if (ev.type === "patch_started") {
      if (phase !== "Patching") {
        setPhase("Patching");
        triggerPhaseBanner("PATCH PHASE!");
      }
      setSpeechBubbles((p) => ({ ...p, [ev.agent]: "patching..." }));
      setBases((prev) => ({
        ...prev,
        [ev.agent]: { ...prev[ev.agent], status: "patching", shield: "blue" },
      }));
    } else if (ev.type === "patch_result") {
      if (ev.fixed) {
        playArcadeSfx("patch", sfxOn);
        showToast(`${ev.agent} patched the bug!`);
      }
      setSpeechBubbles((p) => ({ ...p, [ev.agent]: ev.fixed ? "fixed!" : "still open!" }));
      setBases((prev) => ({
        ...prev,
        [ev.agent]: {
          ...prev[ev.agent],
          status: ev.fixed ? "patched" : "cracked",
          shield: ev.fixed ? "green" : "cracked",
          cracks: ev.fixed ? Math.max(0, (prev[ev.agent]?.cracks ?? 1) - 1) : prev[ev.agent]?.cracks ?? 1,
        },
      }));
    } else if (ev.type === "integration_started") {
      setPhase("Merging");
      triggerPhaseBanner("MERGE!");
    } else if (ev.type === "integration_result") {
      setPhase("Payout");
      triggerPhaseBanner("PAYDAY!");
      setCastleState(ev.build === "pass" ? "built" : "smoke");
      showToast(`MERGE BUILD: ${ev.build.toUpperCase()}`);
    } else if (ev.type === "payout") {
      playArcadeSfx("payout", sfxOn);
      setSpeechBubbles((p) => ({ ...p, [ev.agent]: ev.held ? "held 🔒" : `paid ${ev.splitPct}%` }));
      setBases((prev) => ({
        ...prev,
        [ev.agent]: { ...prev[ev.agent], bountyPct: ev.splitPct, payoutHeld: ev.held },
      }));
    } else if (ev.type === "round_completed") {
      setRoundRunning(false);
      showToast("ROUND COMPLETE!");
      fetch(`${API_URL}/league`)
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (d?.league) setLeague(d.league);
        })
        .catch(() => {});
    }
  }

  // Glitch-free GSAP timeline event player using direct (x, y) tweens
  useEffect(() => {
    if (playingRef.current || playedCount >= queue.length) return;
    playingRef.current = true;

    const ev = queue[playedCount];
    applyEventState(ev, playedCount);

    const tl = gsap.timeline({
      onComplete: () => {
        setActiveLine(null);
        playingRef.current = false;
        setPlayedCount((c) => c + 1);
      },
    });
    tl.timeScale(speedRef.current);
    activeTlRef.current = tl;

    const castlePos = { x: 500, y: 290 };
    const getPt = (id: string) => (id === "__CASTLE__" ? castlePos : positions[id]);

    // Floor duration >= 700ms
    tl.to({}, { duration: 0.72 }, 0);

    if (!reducedMotion && !lite) {
      if ((ev.type === "raid_started" || ev.type === "raid_result") && getPt(ev.attacker) && getPt(ev.target)) {
        const aPt = getPt(ev.attacker)!;
        const tPt = getPt(ev.target)!;
        const isDeflect = ev.type === "raid_result" && !ev.valid;
        setActiveLine({ x1: aPt.x, y1: aPt.y, x2: tPt.x, y2: tPt.y, color: isDeflect ? "#71717a" : "#FF3B30", dashed: true });

        if (squadRef.current) {
          tl.fromTo(
            squadRef.current,
            { x: aPt.x, y: aPt.y, opacity: 1 },
            {
              x: tPt.x,
              y: tPt.y,
              duration: 0.42,
              ease: "power1.inOut",
              yoyo: isDeflect,
              repeat: isDeflect ? 1 : 0,
            },
            0
          );
          tl.set(squadRef.current, { opacity: 0 }, 0.68);
        }

        if (ev.type === "raid_result" && ev.valid) {
          tl.call(
            () => {
              burstParticles(tPt.x, tPt.y, "#FF3B30");
              tl.timeScale(0.15);
              setTimeout(() => tl.timeScale(speedRef.current), 120);
            },
            undefined,
            0.4
          );
          if (mapWrapRef.current) {
            tl.fromTo(
              mapWrapRef.current,
              { x: -5 },
              { x: 5, duration: 0.06, repeat: 4, yoyo: true, clearProps: "x" },
              0.42
            );
          }
        }
      } else if (ev.type === "fix_report_sent" && getPt(ev.attacker) && getPt(ev.target)) {
        const aPt = getPt(ev.attacker)!;
        const tPt = getPt(ev.target)!;
        setActiveLine({ x1: aPt.x, y1: aPt.y, x2: tPt.x, y2: tPt.y, color: "#3DDC97", dashed: true });
        if (messengerRef.current) {
          tl.fromTo(
            messengerRef.current,
            { x: aPt.x, y: aPt.y, opacity: 1 },
            { x: tPt.x, y: tPt.y, duration: 0.55, ease: "power2.out" },
            0
          );
          tl.set(messengerRef.current, { opacity: 0 }, 0.68);
        }
      } else if (ev.type === "patch_result" && getPt(ev.agent)) {
        const p = getPt(ev.agent)!;
        tl.call(() => burstParticles(p.x, p.y, ev.fixed ? "#3DDC97" : "#FFD60A"), undefined, 0.15);
      } else if (ev.type === "payout" && getPt(ev.agent)) {
        const p = getPt(ev.agent)!;
        setActiveLine({ x1: castlePos.x, y1: castlePos.y, x2: p.x, y2: p.y, color: "#FFD60A", dashed: false });
        if (coinRef.current) {
          tl.fromTo(
            coinRef.current,
            { x: castlePos.x, y: castlePos.y, opacity: 1 },
            { x: p.x, y: p.y, duration: 0.52, ease: "power2.out" },
            0
          );
          tl.set(coinRef.current, { opacity: 0 }, 0.68);
        }
      }
    }

    if (pausedRef.current) tl.pause();

    return () => {
      tl.kill();
      activeTlRef.current = null;
      playingRef.current = false;
    };
  }, [queue, playedCount, reducedMotion, lite]);

  async function handleStart(e: React.FormEvent) {
    e.preventDefault();
    if (!spec.trim()) return;
    setStarting(true);
    setError(null);
    setIsReplay(false);
    setPaused(false);
    setElapsedSec(0);
    setLogs([]);
    setSpeechBubbles({});
    setCastleState("idle");
    activeTlRef.current?.kill();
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

      const init: Record<string, BaseState> = {};
      for (const a of data.agents) {
        init[a.id] = {
          id: a.id,
          model: a.model,
          owner: `owner-${a.id.split("-")[0]}`,
          section: "main",
          score: 100,
          cracks: 0,
          trophies: 0,
          status: "idle",
          shield: "none",
          helpReceived: false,
          lastAction: "Ready",
        };
      }
      setBases(init);
      setSections(["main"]);
      setQueue([]);
      setPlayedCount(0);
      setRoundId(data.roundId);
      setActivePrompt(spec);
      setActiveBounty(bounty);
      setRoundRunning(true);
      setPhase("Building");
      showToast("Round started!");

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
          // ignore
        }
      };
      es.onerror = () => es.close();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to start round");
    } finally {
      setStarting(false);
    }
  }

  async function openRound(id: string, replay: boolean, metaOverride?: AgentMeta[]) {
    activeTlRef.current?.kill();
    esRef.current?.close();
    setError(null);
    setRoundId(id);
    setLogs([]);
    setSpeechBubbles({});
    setCastleState("idle");
    setActiveLine(null);
    setPaused(false);

    try {
      const res = await fetch(`${API_URL}/rounds/${encodeURIComponent(id)}/events`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as {
        round?: RoundSummary | null;
        streamEvents: StreamEvent[];
      };
      const events = data.streamEvents ?? [];
      const foundSections = Array.from(
        new Set(events.map((e) => ("section" in e && e.section ? e.section : "main")))
      );
      const secList = foundSections.length > 0 ? foundSections : ["main"];
      setSections(secList);
      setBases(initBasesFromMeta(metaOverride ?? agentMeta, secList));
      setActivePrompt(data.round?.spec ?? "");
      setActiveBounty(data.round?.bounty ?? "");

      if (replay) {
        setIsReplay(true);
        setRoundRunning(true);
        setElapsedSec(0);
        setQueue(events);
        setPlayedCount(0);
        showToast("REPLAY mode active");
      } else {
        setIsReplay(false);
        setRoundRunning(false);
        setQueue(events);
        setPlayedCount(events.length);
        events.forEach((ev, idx) => applyEventState(ev, idx));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load round");
    }
  }

  function focusOnActors(actors: string[]) {
    setPaused(true);
    const pts = actors.map((a) => positions[a]).filter(Boolean);
    if (pts.length === 0) return;
    const avgX = pts.reduce((s, p) => s + p.x, 0) / pts.length;
    const avgY = pts.reduce((s, p) => s + p.y, 0) / pts.length;
    setZoom(1.3);
    setPan({ x: (500 - avgX) * 0.7, y: (290 - avgY) * 0.7 });
  }

  function fitToScreen() {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }

  async function requestAiExplain(raidKey: string, evidence: string) {
    setAiLoadingKey(raidKey);
    try {
      const res = await fetch(`${API_URL}/raids/${encodeURIComponent(raidKey)}/explain`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ evidence, requirement: activePrompt }),
      });
      const data = (await res.json()) as { explanation?: string; error?: string };
      setAiExplanations((prev) => ({
        ...prev,
        [raidKey]: data.explanation ?? data.error ?? "Explanation unavailable",
      }));
    } catch {
      setAiExplanations((prev) => ({ ...prev, [raidKey]: "Failed to fetch AI explanation" }));
    } finally {
      setAiLoadingKey(null);
    }
  }

  function renderLogItem(l: LogEntry) {
    const isExpanded = expandedLogId === l.id;
    const ev = l.ev;
    const raidKey = `${roundId ?? "r"}-${l.id}`;
    const hasEvidence = "evidence" in ev && ev.evidence;
    const commitHash = "commit_hash" in ev ? ev.commit_hash : undefined;
    const txHash = "txHash" in ev ? ev.txHash : undefined;

    return (
      <div key={`${l.side}-${l.id}`} className={`rounded-xl border-2 ${TONE_CLASSES[l.human.tone]} p-2.5 text-xs space-y-1.5 font-body`}>
        <button
          type="button"
          onClick={() => {
            focusOnActors(l.actors);
            setExpandedLogId((cur) => (cur === l.id ? null : l.id));
            setDetailMode("plain");
          }}
          className="w-full text-left flex items-start gap-1.5"
        >
          <span>{l.human.icon}</span>
          <span className="leading-snug font-semibold text-[#14110F]">{l.human.headline}</span>
        </button>

        {isExpanded && (
          <div className="pt-1.5 border-t border-[#14110F]/20 space-y-2 text-[#14110F]">
            <div className="flex items-center gap-1.5 text-[10px] font-log font-bold">
              <button
                type="button"
                onClick={() => setDetailMode("plain")}
                className={`px-2 py-0.5 border-2 border-[#14110F] rounded-full ${detailMode === "plain" ? "bg-[#FFD60A]" : "bg-white"}`}
              >
                Plain
              </button>
              <button
                type="button"
                onClick={() => setDetailMode("technical")}
                className={`px-2 py-0.5 border-2 border-[#14110F] rounded-full ${detailMode === "technical" ? "bg-[#29C5F6]" : "bg-white"}`}
              >
                Technical
              </button>
              {ev.type === "raid_result" && ev.valid && (
                <button
                  type="button"
                  disabled={aiLoadingKey === raidKey}
                  onClick={() => requestAiExplain(raidKey, ev.evidence)}
                  className="ml-auto px-2 py-0.5 border-2 border-[#14110F] rounded-full bg-[#3DDC97]"
                >
                  {aiLoadingKey === raidKey ? "..." : "Explain like I'm new"}
                </button>
              )}
            </div>

            {detailMode === "plain" ? (
              <p className="text-xs leading-relaxed">{l.human.detail}</p>
            ) : (
              <div className="space-y-1 text-[11px] font-log">
                {commitHash && <div>commit: {commitHash}</div>}
                {txHash && (
                  <a href={`https://sepolia.etherscan.io/tx/${txHash}`} target="_blank" rel="noreferrer" className="underline text-blue-700 block">
                    tx: {txHash}
                  </a>
                )}
                {hasEvidence && (
                  <pre className="bg-[#14110F] text-[#F2E8CF] p-2 rounded overflow-x-auto whitespace-pre-wrap max-h-36">
                    {ev.evidence}
                  </pre>
                )}
              </div>
            )}

            {aiExplanations[raidKey] && (
              <div className="bg-[#3DDC97]/25 border-2 border-[#14110F] rounded-lg p-2 text-xs">
                <div className="font-log font-bold text-[10px] uppercase mb-0.5">AI explanation</div>
                {aiExplanations[raidKey]}
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  const attackLogs = logs.filter(
    (l) => l.side === "attack" && (!selectedBaseId || l.actors.includes(selectedBaseId))
  );
  const defenseLogs = logs.filter(
    (l) => l.side === "defense" && (!selectedBaseId || l.actors.includes(selectedBaseId))
  );
  const castlePos = { x: 500, y: 290 };

  return (
    <div className="min-h-screen bg-[#F6F5F0] text-[#14110F] font-body">
      <ArcadeCursor disabled={reducedMotion || lite} />

      {toast && (
        <div role="status" className="fixed bottom-5 right-5 z-[80] bg-white border-[2.5px] border-[#14110F] shadow-[3px_3px_0_#14110F] rounded-full px-4 py-2 text-xs font-bold">
          ★ {toast}
        </div>
      )}

      <main id="main-content" className="max-w-[1460px] mx-auto p-4 space-y-4">
        {/* Clean Sketch-Style HUD (dontlookup.app inspired) */}
        <header className="flex flex-wrap items-start justify-between gap-4">
          {/* Top-Left Metric Block */}
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Link href="/" className="px-2.5 py-1 rounded-full border-2 border-[#14110F] bg-white text-[11px] font-bold hover:bg-[#FFD60A]">
                ◀ HOME
              </Link>
              <span className="px-2.5 py-0.5 rounded-full border-2 border-[#14110F] bg-[#FFD60A] text-[11px] font-bold uppercase">
                {phase}
              </span>
              {isReplay && (
                <span className="px-2.5 py-0.5 rounded-full border-2 border-[#14110F] bg-[#FF3B30] text-white text-[11px] font-bold">
                  REPLAY
                </span>
              )}
            </div>
            <div className="font-display text-3xl tracking-tight">
              {activeBounty || bounty}
            </div>
            <div className="text-xs font-log text-[#14110F]/70 uppercase">
              {String(Math.floor(elapsedSec / 60))}:{String(elapsedSec % 60).padStart(2, "0")} ELAPSED · EVENT {Math.min(playedCount, queue.length)} OF {queue.length}
            </div>
            {activePrompt && (
              <p className="text-xs max-w-md text-[#14110F]/80 truncate">{activePrompt}</p>
            )}
          </div>

          {/* Top-Right Rounded Control Box */}
          <div className="bg-white border-[2.5px] border-[#14110F] shadow-[4px_4px_0_#14110F] rounded-2xl p-3 space-y-2 min-w-[300px]">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-bold uppercase tracking-wider">Arena Controls</div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setPaused((p) => !p)}
                  className="px-2.5 py-1 border-2 border-[#14110F] rounded-lg bg-[#29C5F6] text-xs font-bold"
                >
                  {paused ? "Play" : "Pause"}
                </button>
                <button
                  type="button"
                  onClick={() => setSpeed((s) => (s === 1 ? 2 : s === 2 ? 4 : 1))}
                  className="px-2.5 py-1 border-2 border-[#14110F] rounded-lg bg-[#FFD60A] text-xs font-bold font-log"
                >
                  {speed}x
                </button>
                <button
                  type="button"
                  onClick={() => setSfxOn((v) => !v)}
                  className="px-2.5 py-1 border-2 border-[#14110F] rounded-lg bg-white text-xs font-bold"
                >
                  SFX {sfxOn ? "ON" : "OFF"}
                </button>
                <button
                  type="button"
                  onClick={() => setLite(!lite)}
                  className="px-2.5 py-1 border-2 border-[#14110F] rounded-lg bg-[#3DDC97] text-xs font-bold"
                >
                  {lite ? "Lite" : "Full"}
                </button>
              </div>
            </div>
            {/* Live Ranking Chips */}
            <div ref={leaderboardRef} className="flex items-center gap-1.5 flex-wrap pt-1 border-t border-[#14110F]/15">
              {rankedBases.slice(0, 5).map((b, i) => (
                <span
                  key={b.id}
                  data-flip-id={b.id}
                  className="lb-chip px-2 py-0.5 border-[1.5px] border-[#14110F] rounded-full bg-[#F6F5F0] text-[11px] font-log font-bold"
                >
                  {i === 0 ? "🏆" : `#${i + 1}`} {b.id.split("-")[0]} {b.score}
                </span>
              ))}
            </div>
          </div>
        </header>

        {/* Prompt / Round Bar */}
        <form onSubmit={handleStart} className="bg-white border-[2.5px] border-[#14110F] shadow-[3px_3px_0_#14110F] rounded-2xl p-3 flex flex-wrap items-center gap-2.5">
          <textarea
            rows={1}
            value={spec}
            onChange={(e) => setSpec(e.target.value)}
            placeholder="Describe what you want built..."
            className="flex-1 min-w-[240px] bg-[#F6F5F0] border-2 border-[#14110F] rounded-xl px-3 py-2 text-sm font-body"
          />
          <input
            value={bounty}
            onChange={(e) => setBounty(e.target.value)}
            aria-label="Bounty amount"
            className="w-24 bg-[#F6F5F0] border-2 border-[#14110F] rounded-xl px-2.5 py-2 text-sm font-log"
          />
          <button
            type="submit"
            disabled={starting || !spec.trim()}
            className="px-5 py-2 border-2 border-[#14110F] rounded-full bg-[#FF3B30] text-white text-xs font-bold shadow-[2px_2px_0_#14110F] disabled:opacity-50"
          >
            {starting ? "Starting..." : "Start"}
          </button>
          <select
            aria-label="Select past round"
            value={roundId ?? ""}
            onChange={(e) => e.target.value && openRound(e.target.value, false)}
            className="bg-[#F6F5F0] border-2 border-[#14110F] rounded-xl px-2.5 py-2 text-xs font-log max-w-[180px]"
          >
            <option value="">Past rounds...</option>
            {roundsList.map((r) => (
              <option key={r.id} value={r.id}>
                {r.id} ({r.status})
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={!roundId}
            onClick={() => roundId && openRound(roundId, true)}
            className="px-3 py-2 border-2 border-[#14110F] rounded-full bg-[#FFD60A] text-xs font-bold disabled:opacity-40"
          >
            REPLAY
          </button>
          {roundId && (
            <a
              href={`${API_URL}/rounds/${encodeURIComponent(roundId)}/download`}
              className="px-3 py-2 border-2 border-[#14110F] rounded-full bg-[#3DDC97] text-xs font-bold"
            >
              ZIP
            </a>
          )}
          <div className="flex gap-1 ml-auto">
            {(["arena", "league", "vault"] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTab(t)}
                className={`px-3 py-1.5 border-2 border-[#14110F] rounded-full text-xs font-bold capitalize ${
                  tab === t ? "bg-[#14110F] text-white" : "bg-white"
                }`}
              >
                {t}
              </button>
            ))}
          </div>
        </form>

        {error && (
          <div className="bg-[#FF3B30] text-white border-2 border-[#14110F] rounded-xl px-4 py-2 text-xs font-log">
            ERROR (no mock fallback): {error}
          </div>
        )}

        {tab === "arena" && (
          <div className="flex flex-col lg:flex-row gap-3 items-stretch">
            {/* LEFT PANEL: ATTACK LOG */}
            <aside
              data-lenis-prevent
              className={`${showAttackPanel ? "lg:w-72" : "lg:w-12"} bg-white border-[2.5px] border-[#14110F] shadow-[3px_3px_0_#14110F] rounded-2xl flex flex-col overflow-hidden shrink-0`}
            >
              <button
                type="button"
                onClick={() => setShowAttackPanel((v) => !v)}
                className="p-2.5 border-b-2 border-[#14110F] bg-[#FF3B30] text-white text-xs font-bold flex items-center justify-between"
              >
                {showAttackPanel ? <span>⚔️ Attack Log {selectedBaseId ? `(${selectedBaseId})` : ""}</span> : <span>⚔️</span>}
                <span>{showAttackPanel ? "◀" : "▶"}</span>
              </button>
              {showAttackPanel && (
                <div className="flex-1 overflow-y-auto p-2 space-y-2 max-h-[540px]">
                  {attackLogs.length === 0 ? (
                    <p className="text-xs text-[#14110F]/60 p-2">No attacks yet.</p>
                  ) : (
                    attackLogs.map(renderLogItem)
                  )}
                </div>
              )}
            </aside>

            {/* CENTER: SKETCH-PEOPLE ARENA STAGE */}
            <section
              ref={mapWrapRef}
              data-lenis-prevent
              className="flex-1 bg-[#F6F5F0] border-[2.5px] border-[#14110F] shadow-[4px_4px_0_#14110F] rounded-2xl relative overflow-hidden min-h-[540px]"
            >
              <div
                ref={bannerRef}
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 -translate-y-1/2 inset-x-0 z-30 bg-[#FFD60A] text-[#14110F] border-y-4 border-[#14110F] py-2 text-center font-display text-2xl opacity-0"
              >
                {phaseBanner}
              </div>

              <div className="absolute top-3 right-3 z-20 flex gap-2">
                {selectedBaseId && (
                  <button
                    type="button"
                    onClick={() => setSelectedBaseId(null)}
                    className="px-2.5 py-1 border-2 border-[#14110F] rounded-full bg-[#FF3B30] text-white text-xs font-bold"
                  >
                    Clear ({selectedBaseId})
                  </button>
                )}
                <button
                  type="button"
                  onClick={fitToScreen}
                  className="px-2.5 py-1 border-2 border-[#14110F] rounded-full bg-white text-xs font-bold"
                >
                  Fit view
                </button>
              </div>

              <svg
                viewBox="0 0 1000 580"
                className="w-full h-[540px] cursor-grab active:cursor-grabbing"
                onWheel={(e) => {
                  e.preventDefault();
                  setZoom((z) => Math.max(0.65, Math.min(2.2, z + (e.deltaY < 0 ? 0.1 : -0.1))));
                }}
                onMouseDown={(e) => {
                  dragRef.current = { dragging: true, x: e.clientX - pan.x, y: e.clientY - pan.y };
                }}
                onMouseMove={(e) => {
                  if (!dragRef.current.dragging) return;
                  setPan({ x: e.clientX - dragRef.current.x, y: e.clientY - dragRef.current.y });
                }}
                onMouseUp={() => (dragRef.current.dragging = false)}
                onMouseLeave={() => (dragRef.current.dragging = false)}
              >
                <g transform={`translate(${pan.x}, ${pan.y}) translate(500, 290) scale(${zoom}) translate(-500, -290)`}>
                  {/* Territory Regions */}
                  {territories.map((t) => (
                    <g key={t.id}>
                      <ellipse cx={t.cx} cy={t.cy} rx={t.rx} ry={t.ry} fill="rgba(20,17,15,0.03)" stroke="#14110F" strokeWidth="1.5" strokeDasharray="6 6" />
                      <text x={t.cx} y={t.cy - t.ry + 20} textAnchor="middle" fontSize="12" fontWeight="bold" fill="#14110F">
                        {t.label} ({t.id})
                      </text>
                    </g>
                  ))}

                  {/* Central Bounty Vault / Judge */}
                  <g transform={`translate(${castlePos.x}, ${castlePos.y})`}>
                    <ellipse cx="0" cy="22" rx="34" ry="10" fill="rgba(20,17,15,0.12)" />
                    <rect x="-24" y="-18" width="48" height="36" rx="6" fill={castleState === "built" ? "#3DDC97" : "#FFFFFF"} stroke="#14110F" strokeWidth="2.5" />
                    <circle cx="0" cy="0" r="10" fill={castleState === "smoke" ? "#FF3B30" : "#FFD60A"} stroke="#14110F" strokeWidth="2" />
                    <text y="36" textAnchor="middle" fontSize="10" fill="#14110F" fontWeight="bold">
                      VAULT ({castleState})
                    </text>
                  </g>

                  {/* Active interaction line */}
                  {activeLine && (
                    <line
                      x1={activeLine.x1}
                      y1={activeLine.y1}
                      x2={activeLine.x2}
                      y2={activeLine.y2}
                      stroke={activeLine.color}
                      strokeWidth="2.5"
                      strokeDasharray={activeLine.dashed ? "6 4" : undefined}
                    />
                  )}

                  {/* Agents Represented as Sketch People (dontlookup.app style) */}
                  {baseList.map((b, idx) => {
                    const p = positions[b.id];
                    if (!p) return null;
                    const hpPct = Math.max(0, Math.min(100, Math.round((b.score / 150) * 100)));
                    const isFailed = b.status === "failed";
                    const isSelected = selectedBaseId === b.id;
                    const rank = rankMap[b.id] ?? 1;
                    const coat = COAT_COLORS[idx % COAT_COLORS.length];
                    const bubble = speechBubbles[b.id];

                    return (
                      <g
                        key={b.id}
                        transform={`translate(${p.x}, ${p.y})`}
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedBaseId((prev) => (prev === b.id ? null : b.id));
                        }}
                        className="cursor-pointer"
                        opacity={isFailed ? 0.35 : 1}
                      >
                        <title>{isFailed ? `Failed: ${b.failedReason}` : `${b.id} — ${b.lastAction}`}</title>

                        {/* Ground shadow oval */}
                        <ellipse cx="4" cy="22" rx="18" ry="6" fill="rgba(20,17,15,0.16)" />

                        {/* Selection or Shield ring */}
                        {(isSelected || b.shield !== "none") && (
                          <circle
                            r="32"
                            fill="none"
                            stroke={
                              b.shield === "green"
                                ? "#3DDC97"
                                : b.shield === "blue"
                                  ? "#29C5F6"
                                  : b.shield === "cracked"
                                    ? "#FF3B30"
                                    : "#14110F"
                            }
                            strokeWidth="2.5"
                            strokeDasharray={b.shield === "cracked" ? "4 3" : undefined}
                          />
                        )}

                        {/* Speech Bubble (like "fine", "and then", "wait, what?") */}
                        {bubble && (
                          <g transform="translate(0, -56)">
                            <rect x="-48" y="-22" width="96" height="22" rx="10" fill="#FFFFFF" stroke="#14110F" strokeWidth="2" />
                            <polygon points="-5,0 5,0 0,6" fill="#FFFFFF" stroke="#14110F" strokeWidth="2" />
                            <line x1="-4" y1="0" x2="4" y2="0" stroke="#FFFFFF" strokeWidth="2.5" />
                            <text x="0" y="-8" textAnchor="middle" fontSize="9.5" fontWeight="bold" fill="#14110F">
                              {bubble.slice(0, 18)}
                            </text>
                          </g>
                        )}

                        {/* Ink-Sketch Person */}
                        {/* Legs */}
                        <line x1="-5" y1="10" x2="-6" y2="21" stroke="#14110F" strokeWidth="2.8" strokeLinecap="round" />
                        <line x1="5" y1="10" x2="6" y2="21" stroke="#14110F" strokeWidth="2.8" strokeLinecap="round" />
                        {/* Torso / Coat */}
                        <path
                          d="M -11 -6 C -11 -10, 11 -10, 11 -6 L 13 11 L -13 11 Z"
                          fill={isFailed ? "#d4d4d8" : coat}
                          stroke="#14110F"
                          strokeWidth="2.4"
                          strokeLinejoin="round"
                        />
                        {/* Arms */}
                        <line x1="-11" y1="-4" x2="-17" y2="6" stroke="#14110F" strokeWidth="2.4" strokeLinecap="round" />
                        <line x1="11" y1="-4" x2="17" y2="6" stroke="#14110F" strokeWidth="2.4" strokeLinecap="round" />
                        {/* Head */}
                        <circle cx="0" cy="-19" r="9" fill="#FFFFFF" stroke="#14110F" strokeWidth="2.4" />
                        {/* Eyes */}
                        <circle cx="-3" cy="-20" r="1.3" fill="#14110F" />
                        <circle cx="3" cy="-20" r="1.3" fill="#14110F" />

                        {/* Rank / Status Props */}
                        {rank === 1 && !isFailed && (
                          <text x="15" y="-22" fontSize="11">👑</text>
                        )}
                        {b.helpReceived && <text x="-23" y="-14" fontSize="10">📜</text>}
                        {b.bountyPct !== undefined && (
                          <text x="20" y="10" fontSize="11">{b.payoutHeld ? "🔒" : "🪙"}</text>
                        )}
                        {b.floatText && (
                          <text x="0" y="-36" textAnchor="middle" fontSize="10" fontWeight="bold" fill="#FF3B30">
                            {b.floatText}
                          </text>
                        )}

                        {/* Compact HP bar + Name below person */}
                        <rect x="-26" y="27" width="52" height="5" rx="2" fill="#e4e4e7" stroke="#14110F" strokeWidth="1" />
                        <rect
                          x="-26"
                          y="27"
                          width={Math.round((52 * hpPct) / 100)}
                          height="5"
                          rx="2"
                          fill={b.status === "hit" ? "#FF3B30" : "#3DDC97"}
                          style={{ transition: "width 0.35s steps(6)" }}
                        />
                        <text x="0" y="43" textAnchor="middle" fontSize="10" fontWeight="bold" fill="#14110F">
                          {b.id} ({b.score})
                        </text>
                        <text x="0" y="54" textAnchor="middle" fontSize="8.5" fill="#52525b" fontFamily="monospace">
                          {b.model}
                        </text>
                      </g>
                    );
                  })}

                  {/* Direct-Coordinate GSAP Actors */}
                  <g ref={squadRef} opacity="0">
                    <circle cx="-5" cy="0" r="4" fill="#FF3B30" stroke="#14110F" strokeWidth="1.5" />
                    <circle cx="0" cy="-4" r="4" fill="#FFD60A" stroke="#14110F" strokeWidth="1.5" />
                    <circle cx="5" cy="0" r="4" fill="#FF3B30" stroke="#14110F" strokeWidth="1.5" />
                  </g>
                  <g ref={messengerRef} opacity="0">
                    <text fontSize="16" textAnchor="middle" dominantBaseline="central">✈️</text>
                  </g>
                  <g ref={coinRef} opacity="0">
                    <text fontSize="15" textAnchor="middle" dominantBaseline="central">🪙</text>
                  </g>

                  {Array.from({ length: PARTICLE_POOL_SIZE }).map((_, idx) => (
                    <circle
                      key={`pt-${idx}`}
                      ref={(el) => {
                        particleRefs.current[idx] = el;
                      }}
                      cx="-100"
                      cy="-100"
                      r="3"
                      opacity="0"
                    />
                  ))}
                </g>
              </svg>
            </section>

            {/* RIGHT PANEL: DEFENSE LOG */}
            <aside
              data-lenis-prevent
              className={`${showDefensePanel ? "lg:w-72" : "lg:w-12"} bg-white border-[2.5px] border-[#14110F] shadow-[3px_3px_0_#14110F] rounded-2xl flex flex-col overflow-hidden shrink-0`}
            >
              <button
                type="button"
                onClick={() => setShowDefensePanel((v) => !v)}
                className="p-2.5 border-b-2 border-[#14110F] bg-[#29C5F6] text-[#14110F] text-xs font-bold flex items-center justify-between"
              >
                <span>{showDefensePanel ? "▶" : "◀"}</span>
                {showDefensePanel ? <span>🛡️ Defense Log {selectedBaseId ? `(${selectedBaseId})` : ""}</span> : <span>🛡️</span>}
              </button>
              {showDefensePanel && (
                <div className="flex-1 overflow-y-auto p-2 space-y-2 max-h-[540px]">
                  {defenseLogs.length === 0 ? (
                    <p className="text-xs text-[#14110F]/60 p-2">No defense events yet.</p>
                  ) : (
                    defenseLogs.map(renderLogItem)
                  )}
                </div>
              )}
            </aside>
          </div>
        )}

        {tab === "league" && (
          <section className="bg-white border-[2.5px] border-[#14110F] shadow-[3px_3px_0_#14110F] rounded-2xl p-5 space-y-3">
            <h2 className="font-display text-lg">LEAGUE LEADERBOARD</h2>
            {league.map((a) => (
              <div key={a.agentId} className="flex justify-between items-center border-b border-[#14110F]/20 pb-2 font-log text-sm">
                <span>🏆 #{a.rank} {a.ensName ?? a.agentId}</span>
                <span className="font-bold">{a.score} pts ({a.bountyPct}%)</span>
              </div>
            ))}
          </section>
        )}

        {tab === "vault" && (
          <section className="bg-white border-[2.5px] border-[#14110F] shadow-[3px_3px_0_#14110F] rounded-2xl p-5 space-y-3">
            <h2 className="font-display text-lg">BLOXCHAIN VAULT</h2>
            {league.map((a) => (
              <div key={a.agentId} className="flex justify-between items-center border-b border-[#14110F]/20 pb-2 font-log text-sm">
                <span>{a.ensName ?? a.agentId}</span>
                <span className="font-bold">{a.bountyPct}%</span>
              </div>
            ))}
          </section>
        )}
      </main>
    </div>
  );
}
