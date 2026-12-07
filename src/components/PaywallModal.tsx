"use client";

import { useState } from "react";
import { PLANS, type PlanId } from "@/lib/types";

interface PaywallModalProps {
  open: boolean;
  onClose: () => void;
  reason?: string | null;
  onEntitled?: () => void;
}

export default function PaywallModal({ open, onClose, reason, onEntitled }: PaywallModalProps) {
  const [busy, setBusy] = useState<PlanId | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notConfigured, setNotConfigured] = useState(false);

  if (!open) return null;

  async function checkout(plan: PlanId) {
    setBusy(plan);
    setError(null);
    try {
      const sid = localStorage.getItem("trapsniffr_sid") ?? undefined;
      const res = await fetch("/api/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(sid ? { "x-ts-session": sid } : {}) },
        body: JSON.stringify({ plan, sessionId: sid }),
      });
      const data = (await res.json()) as { ok: boolean; configured?: boolean; url?: string; error?: string };
      if (data.ok && data.url) {
        window.location.href = data.url;
        return;
      }
      if (data.configured === false) {
        setNotConfigured(true);
      }
      setError(data.error ?? "Checkout could not be started.");
    } catch {
      setError("Network error starting checkout. Try again.");
    } finally {
      setBusy(null);
    }
  }

  const planIds = Object.keys(PLANS) as PlanId[];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Upgrade plans"
      onClick={onClose}
    >
      <div
        className="ts-card ts-fade-up ts-scroll max-h-[90vh] w-full max-w-3xl overflow-y-auto p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-2xl font-bold text-ink">Fuel the Sniffer</h2>
            <p className="mt-1 text-sm text-dim">
              {reason ??
                "Free Sniff gives you 10 fresh scans per UTC day. Upgrade for unlimited scanning and full raw forensics."}
            </p>
          </div>
          <button
            onClick={onClose}
            aria-label="Close"
            className="rounded-md border border-edge px-2.5 py-1 font-mono text-sm text-dim transition-colors hover:border-critical hover:text-critical"
          >
            ✕
          </button>
        </div>

        {reason && (
          <div className="mt-4 rounded-lg border border-critical/40 bg-critical/10 px-4 py-3 font-mono text-xs text-critical">
            {reason}
          </div>
        )}

        <div className="mt-6 grid gap-4 md:grid-cols-3">
          {planIds.map((id) => {
            const plan = PLANS[id];
            const highlight = id !== "scan_pack_100";
            return (
              <div
                key={id}
                className={`flex flex-col rounded-xl border p-5 ${highlight ? "border-moderate/50 bg-moderate/5" : "border-edge bg-void/40"}`}
              >
                <h3 className="font-mono text-xs font-bold uppercase tracking-widest text-moderate">
                  {plan.name}
                </h3>
                <div className="mt-3 flex items-baseline gap-1">
                  <span className="font-mono text-3xl font-bold text-ink">{plan.price}</span>
                  <span className="text-xs text-dim">{plan.cadence}</span>
                </div>
                <p className="mt-2 text-xs leading-relaxed text-dim">{plan.blurb}</p>
                <ul className="mt-4 flex-1 space-y-2">
                  {plan.perks.map((perk) => (
                    <li key={perk} className="flex items-start gap-2 text-xs text-ink">
                      <span className="mt-0.5 text-low">▸</span>
                      {perk}
                    </li>
                  ))}
                </ul>
                <button
                  onClick={() => checkout(id)}
                  disabled={busy !== null}
                  className={`mt-5 rounded-md px-4 py-2.5 font-mono text-xs font-bold transition-transform disabled:opacity-50 ${
                    highlight
                      ? "bg-moderate text-void hover:scale-[1.02]"
                      : "border border-edge text-ink hover:border-moderate hover:text-moderate"
                  }`}
                >
                  {busy === id ? "REDIRECTING…" : id === "scan_pack_100" ? "BUY PACK" : "UPGRADE"}
                </button>
              </div>
            );
          })}
        </div>

        {error && (
          <div
            className={`mt-5 rounded-lg border px-4 py-3 font-mono text-xs ${
              notConfigured
                ? "border-high/40 bg-high/10 text-high"
                : "border-critical/40 bg-critical/10 text-critical"
            }`}
          >
            {notConfigured ? "Billing not configured on this deployment: " : "Checkout error: "}
            {error}
          </div>
        )}

        <p className="mt-5 font-mono text-[10px] leading-relaxed text-dim">
          Payments are processed by Stripe. Entitlements are issued as signed server-side tokens — Pro
          unlocks unlimited fresh scans, Scan Boost Pack adds +100 credits. Subscriptions can be cancelled
          anytime; access runs to the end of the paid term.
        </p>
      </div>
    </div>
  );
}
