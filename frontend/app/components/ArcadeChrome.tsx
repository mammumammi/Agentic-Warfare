"use client";

import { useEffect, useRef, useState } from "react";
import gsap from "gsap";
import { useGSAP } from "@gsap/react";

gsap.registerPlugin(useGSAP);

export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReduced(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setReduced(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  return reduced;
}

export function useLiteMode(): [boolean, (v: boolean) => void] {
  const [lite, setLite] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("lite") === "1") {
      setLite(true);
      return;
    }

    // Auto-fallback if measured FPS < 40 for 2s
    let frames = 0;
    let lowSeconds = 0;
    let last = performance.now();
    let rafId = 0;

    const loop = (now: number) => {
      frames++;
      if (now - last >= 1000) {
        const fps = (frames * 1000) / (now - last);
        frames = 0;
        last = now;
        if (fps < 40) lowSeconds++;
        else lowSeconds = 0;
        if (lowSeconds >= 2) {
          setLite(true);
          return;
        }
      }
      rafId = requestAnimationFrame(loop);
    };
    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }, []);

  return [lite, setLite];
}

export function ArcadeCursor({ disabled }: { disabled: boolean }) {
  const ringRef = useRef<HTMLDivElement | null>(null);
  const [desktop, setDesktop] = useState(false);

  useEffect(() => {
    const isTouch = "ontouchstart" in window || navigator.maxTouchPoints > 0;
    const isSmall = window.innerWidth < 768;
    const ok = !disabled && !isTouch && !isSmall;
    setDesktop(ok);
    if (ok) {
      document.documentElement.classList.add("arcade-cursor-active");
    } else {
      document.documentElement.classList.remove("arcade-cursor-active");
    }
    return () => document.documentElement.classList.remove("arcade-cursor-active");
  }, [disabled]);

  useGSAP(
    () => {
      if (!desktop || !ringRef.current) return;
      const xTo = gsap.quickTo(ringRef.current, "x", { duration: 0.14, ease: "power3" });
      const yTo = gsap.quickTo(ringRef.current, "y", { duration: 0.14, ease: "power3" });
      const onMove = (e: MouseEvent) => {
        xTo(e.clientX - 14);
        yTo(e.clientY - 14);
      };
      window.addEventListener("mousemove", onMove, { passive: true });
      return () => window.removeEventListener("mousemove", onMove);
    },
    { dependencies: [desktop] }
  );

  if (!desktop) return null;
  return (
    <div
      ref={ringRef}
      aria-hidden="true"
      className="fixed top-0 left-0 w-7 h-7 rounded-full border-2 border-[#FF3B30] pointer-events-none z-[70] mix-blend-difference"
    />
  );
}

export function ArcadeControls({
  crt,
  onToggleCrt,
  dark,
  onToggleDark,
  lite,
  onToggleLite,
}: {
  crt: boolean;
  onToggleCrt: () => void;
  dark: boolean;
  onToggleDark: () => void;
  lite: boolean;
  onToggleLite: () => void;
}) {
  return (
    <div className="flex items-center gap-1.5">
      <button
        type="button"
        onClick={onToggleCrt}
        aria-pressed={crt}
        className="arcade-btn px-2.5 py-1 text-[10px] font-hud bg-[#FFD60A] text-[#14110F]"
      >
        CRT {crt ? "ON" : "OFF"}
      </button>
      <button
        type="button"
        onClick={onToggleDark}
        aria-pressed={dark}
        className="arcade-btn px-2.5 py-1 text-[10px] font-hud bg-[#29C5F6] text-[#14110F]"
      >
        {dark ? "PAPER" : "DARK"}
      </button>
      <button
        type="button"
        onClick={onToggleLite}
        aria-pressed={lite}
        className="arcade-btn px-2.5 py-1 text-[10px] font-hud bg-[#3DDC97] text-[#14110F]"
      >
        {lite ? "LITE" : "FULL"}
      </button>
    </div>
  );
}
