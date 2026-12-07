"use client";

import { useEffect, useState } from "react";

const STEPS = [
  {
    title: "Paste any token address",
    body: "Drop in a token address from any of 10+ chains — Ethereum, Base, BNB, Arbitrum, Polygon, Optimism, Avalanche, Solana, Sui, Bitcoin, TON, Tron and more. TrapSniffr auto-detects the chain from the address format, or you can pin one manually.",
    accent: "#00E5FF",
    tag: "STEP 1 / 4",
  },
  {
    title: "Parallel multi-agent checks run",
    body: "Four specialist agents fan out in parallel: the Router validates the address, the Honeypot Sim runs sell simulation, tax and deny-list checks, LP & Authorities audits liquidity locks, mint authority and admin controls, and Market & Flow pulls live liquidity and FDV.",
    accent: "#00FF94",
    tag: "STEP 2 / 4",
  },
  {
    title: "Read the 0–100 Risk Score",
    body: "Every check feeds a deterministic scoring engine — no AI guessing. 0–24 is LOW (green), 25–49 MODERATE (cyan), 50–74 HIGH (amber), 75–100 CRITICAL (red). Hard Vetoes floor the score instantly: confirmed sell revert or ≥90% sell tax → 95, unlocked LP + active mint → 90, unverified EVM source → 75.",
    accent: "#FFB800",
    tag: "STEP 3 / 4",
  },
  {
    title: "Plain English first, forensics second",
    body: "A grounded AI briefing explains the verdict in plain English — strictly built from the observed data, never invented. Below it, forensic tabs break out Honeypot Checks, Rug Pull & LP, Holders & Market, and the full Raw JSON export.",
    accent: "#FF2A6D",
    tag: "STEP 4 / 4",
  },
];

export default function OnboardingModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const [step, setStep] = useState(0);

  useEffect(() => {
    if (!open) setStep(0);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const current = STEPS[step] as (typeof STEPS)[number];
  const isLast = step === STEPS.length - 1;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="How TrapSniffr works"
      onClick={onClose}
    >
      <div
        className="ts-card ts-fade-up w-full max-w-lg p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <span
            className="font-mono text-[11px] font-semibold tracking-[0.25em]"
            style={{ color: current.accent }}
          >
            {current.tag}
          </span>
          <div className="flex items-center gap-1.5">
            {STEPS.map((_, i) => (
              <span
                key={i}
                className="h-1.5 w-6 rounded-full transition-colors"
                style={{ background: i <= step ? current.accent : "#1E222D" }}
              />
            ))}
          </div>
        </div>

        <h2 className="mt-4 text-2xl font-bold text-ink">{current.title}</h2>
        <p className="mt-3 text-sm leading-relaxed text-dim">{current.body}</p>

        <div className="mt-6 flex items-center justify-between">
          <button
            onClick={onClose}
            className="rounded-md px-3 py-2 font-mono text-xs text-dim transition-colors hover:text-ink"
          >
            {isLast ? "START SNIFFING" : "SKIP"}
          </button>
          <div className="flex gap-2">
            {step > 0 && (
              <button
                onClick={() => setStep((s) => s - 1)}
                className="rounded-md border border-edge px-4 py-2 font-mono text-xs text-dim transition-colors hover:border-moderate hover:text-moderate"
              >
                BACK
              </button>
            )}
            <button
              onClick={() => (isLast ? onClose() : setStep((s) => s + 1))}
              className="rounded-md px-5 py-2 font-mono text-xs font-bold text-void transition-transform hover:scale-[1.03]"
              style={{ background: current.accent }}
            >
              {isLast ? "GOT IT" : "NEXT →"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
