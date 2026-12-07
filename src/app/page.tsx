"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import AuditDashboard from "@/components/AuditDashboard";
import OnboardingModal from "@/components/OnboardingModal";
import PaywallModal from "@/components/PaywallModal";
import { CHAINS, detectChains, validateAddress } from "@/lib/chains";
import type {
  AuditErrorResponse,
  AuditResponse,
  EntitlementPayload,
} from "@/lib/types";

const TAGLINES = [
  "Sniff out the exit risk before you enter.",
  "Sniff hidden contract traps in seconds.",
  "Any token on 10+ chains scored 0–100 before you trade.",
];

const STAGE_LABELS = ["1/4 Router", "2/4 Honeypot Sim", "3/4 LP & Authorities", "4/4 Plain-English Verdict"];

interface RecentScan {
  address: string;
  chain: string;
  chainLabel: string;
  score: number;
  tier: string;
  color: string;
  at: number;
}

const TIER_COLORS: Record<string, string> = {
  LOW: "#00FF94",
  MODERATE: "#00E5FF",
  HIGH: "#FFB800",
  CRITICAL: "#FF2A6D",
};

function loadRecent(): RecentScan[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem("trapsniffr_recent");
    if (!raw) return [];
    const parsed = JSON.parse(raw) as RecentScan[];
    return Array.isArray(parsed) ? parsed.slice(0, 8) : [];
  } catch {
    return [];
  }
}

function ensureSessionId(): string {
  let sid = localStorage.getItem("trapsniffr_sid");
  if (!sid || !/^[0-9a-fA-F-]{8,64}$/.test(sid)) {
    sid = crypto.randomUUID();
    localStorage.setItem("trapsniffr_sid", sid);
  }
  return sid;
}

function loadEntitlement(): EntitlementPayload | null {
  try {
    const raw = localStorage.getItem("trapsniffr_ent");
    if (!raw) return null;
    const parsed = JSON.parse(raw) as EntitlementPayload;
    if (parsed.proUntil && parsed.proUntil < Date.now() && parsed.credits <= 0) return null;
    return parsed;
  } catch {
    return null;
  }
}

export default function HomePage() {
  const [taglineIndex, setTaglineIndex] = useState(0);
  const [address, setAddress] = useState("");
  const [chain, setChain] = useState<string>("auto");
  const [detected, setDetected] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [stage, setStage] = useState(-1);
  const [result, setResult] = useState<AuditResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [quotaExceeded, setQuotaExceeded] = useState(false);
  const [cached, setCached] = useState(false);
  const [onboarding, setOnboarding] = useState(false);
  const [paywall, setPaywall] = useState(false);
  const [paywallReason, setPaywallReason] = useState<string | null>(null);
  const [recent, setRecent] = useState<RecentScan[]>([]);
  const [entitlement, setEntitlement] = useState<EntitlementPayload | null>(null);
  const [quotaLabel, setQuotaLabel] = useState<string>("10 Free Scans/Day");
  const dashboardRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const t = setInterval(() => setTaglineIndex((i) => (i + 1) % TAGLINES.length), 4000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    setRecent(loadRecent());
    ensureSessionId();
    setEntitlement(loadEntitlement());
    if (!localStorage.getItem("trapsniffr_onboarded")) {
      setOnboarding(true);
    }
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const sessionIdParam = params.get("session_id");
    if (params.get("checkout") === "success" && sessionIdParam) {
      (async () => {
        try {
          const res = await fetch(`/api/entitlements?session_id=${encodeURIComponent(sessionIdParam)}`);
          const data = (await res.json()) as { ok: boolean; entitlement?: EntitlementPayload; error?: string };
          if (data.ok && data.entitlement) {
            localStorage.setItem("trapsniffr_ent", JSON.stringify(data.entitlement));
            setEntitlement(data.entitlement);
            setPaywallReason(null);
            setPaywall(false);
          } else if (data.error) {
            setPaywall(true);
            setPaywallReason(`Could not activate your purchase: ${data.error}`);
          }
        } catch {
          setPaywall(true);
          setPaywallReason("Could not verify your purchase with the billing provider.");
        }
        window.history.replaceState({}, "", "/");
      })();
    }
  }, []);

  useEffect(() => {
    if (entitlement) {
      if (entitlement.proUntil && entitlement.proUntil > Date.now()) {
        setQuotaLabel("PRO · Unlimited");
      } else if (entitlement.credits > 0) {
        setQuotaLabel(`+${entitlement.credits} Credits`);
      } else {
        setQuotaLabel("10 Free Scans/Day");
      }
    } else {
      setQuotaLabel("10 Free Scans/Day");
    }
  }, [entitlement]);

  useEffect(() => {
    if (!address.trim()) {
      setDetected(null);
      return;
    }
    const d = detectChains(address.trim());
    setDetected(d ? d.primary.label : null);
  }, [address]);

  const closeOnboarding = useCallback(() => {
    setOnboarding(false);
    localStorage.setItem("trapsniffr_onboarded", "1");
  }, []);

  const runScan = useCallback(async () => {
    setError(null);
    setQuotaExceeded(false);
    setResult(null);
    setCached(false);

    const validation = validateAddress(address, chain);
    if (!validation.ok) {
      setError(validation.error ?? "Invalid token address.");
      return;
    }

    setScanning(true);
    setStage(0);
    const stageTimer = setInterval(() => {
      setStage((s) => (s < 3 ? s + 1 : s));
    }, 1400);

    try {
      const sid = ensureSessionId();
      const res = await fetch("/api/audit", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-ts-session": sid,
          ...(entitlement ? { "x-ts-ent": localStorage.getItem("trapsniffr_ent") ?? "" } : {}),
        },
        body: JSON.stringify({ address: validation.normalized, chain }),
      });
      const data = (await res.json()) as AuditResponse | AuditErrorResponse;

      if (res.ok && data.ok) {
        setResult(data);
        setCached(data.cached);
        if (data.quota) {
          if (data.quota.tier === "pro") setQuotaLabel("PRO · Unlimited");
          else if (data.quota.credits > 0) setQuotaLabel(`+${data.quota.credits} Credits`);
          else
            setQuotaLabel(
              data.quota.freshScansRemaining >= 0
                ? `${data.quota.freshScansRemaining} Free Scans Left Today`
                : "10 Free Scans/Day",
            );
        }
        const tierColor = TIER_COLORS[data.assessment.tier] ?? "#00E5FF";
        const entry: RecentScan = {
          address: data.request.address,
          chain: data.request.chain,
          chainLabel: data.request.chainLabel,
          score: data.assessment.riskScore,
          tier: data.assessment.tier,
          color: tierColor,
          at: Date.now(),
        };
        const next = [entry, ...loadRecent().filter((r) => r.address !== entry.address)].slice(0, 8);
        localStorage.setItem("trapsniffr_recent", JSON.stringify(next));
        setRecent(next);
        setTimeout(() => dashboardRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 100);
      } else {
        const err = data as AuditErrorResponse;
        if (err.code === "quota_exceeded") {
          setQuotaExceeded(true);
          setPaywall(true);
          setPaywallReason(err.error);
        }
        setError(err.error ?? "Scan failed. Try again.");
      }
    } catch {
      setError("Network error reaching the TrapSniffr pipeline. Check your connection and retry.");
    } finally {
      clearInterval(stageTimer);
      setScanning(false);
      setStage(-1);
    }
  }, [address, chain, entitlement]);

  const detectedChainsForInput = address.trim() ? detectChains(address.trim()) : null;

  return (
    <main className="mx-auto min-h-screen w-full max-w-6xl px-4 pb-20 pt-6">
      <header className="flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <span className="text-2xl">🐕</span>
          <div>
            <span className="font-mono text-lg font-bold tracking-tight text-ink">
              Trap<span className="text-moderate ts-glow">Sniffr</span>
            </span>
            <span className="ml-2 rounded border border-edge px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-widest text-dim">
              AI
            </span>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => setOnboarding(true)}
            className="rounded-md border border-edge px-3 py-1.5 font-mono text-xs text-dim transition-colors hover:border-moderate hover:text-moderate"
          >
            How It Works
          </button>
          <button
            onClick={() => {
              setPaywallReason(null);
              setPaywall(true);
            }}
            className="rounded-md border border-moderate/50 bg-moderate/10 px-3 py-1.5 font-mono text-xs font-semibold text-moderate transition-colors hover:bg-moderate/20"
          >
            {quotaLabel}
          </button>
        </div>
      </header>

      <section className="mt-16 text-center">
        <span
          key={taglineIndex}
          className="ts-tagline inline-block rounded-full border border-edge bg-surface px-4 py-1.5 font-mono text-xs text-moderate"
        >
          {TAGLINES[taglineIndex]}
        </span>
        <h1 className="mx-auto mt-6 max-w-3xl text-4xl font-bold leading-tight tracking-tight text-ink sm:text-5xl">
          Sniff out hidden <span className="text-critical ts-glow">honeypots</span> and{" "}
          <span className="text-high ts-glow">rug vectors</span> in real time.
        </h1>
        <p className="mx-auto mt-4 max-w-2xl text-sm leading-relaxed text-dim sm:text-base">
          TrapSniffr runs parallel honeypot simulations, liquidity lock audits, and authority checks across
          10+ chains—delivering a deterministic 0–100 Risk Score and plain-English breakdown in seconds.
        </p>
      </section>

      <section className="ts-card mt-10 p-5 sm:p-6">
        <div className="flex flex-col gap-3 sm:flex-row">
          <div className="relative flex-1">
            <input
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !scanning) runScan();
              }}
              placeholder="Paste any token address (EVM, Solana, Sui, Bitcoin, TON, Tron…)"
              spellCheck={false}
              autoComplete="off"
              className="ts-input w-full rounded-lg px-4 py-3.5 pr-40 font-mono text-sm placeholder:text-dim/60"
            />
            {detected && (
              <span className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full border border-low/40 bg-low/10 px-2.5 py-1 font-mono text-[10px] font-semibold text-low">
                {detected.toUpperCase()} {detectedChainsForInput && detectedChainsForInput.alternates.length > 0 ? `(+${detectedChainsForInput.alternates.length})` : ""}
              </span>
            )}
          </div>
          <select
            value={chain}
            onChange={(e) => setChain(e.target.value)}
            className="ts-input rounded-lg px-3 py-3.5 font-mono text-xs text-ink"
            aria-label="Chain selector"
          >
            <option value="auto">AUTO-DETECT</option>
            {CHAINS.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
          <button
            onClick={runScan}
            disabled={scanning}
            className="rounded-lg bg-moderate px-8 py-3.5 font-mono text-sm font-bold text-void transition-transform hover:scale-[1.02] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {scanning ? "SNIFFING…" : "SNIFF TOKEN"}
          </button>
        </div>

        {detectedChainsForInput && detectedChainsForInput.alternates.length > 0 && (
          <p className="mt-2 font-mono text-[10px] text-dim">
            Also matches: {detectedChainsForInput.alternates.map((c) => c.label).join(", ")} — pin a chain to
            disambiguate.
          </p>
        )}

        {scanning && (
          <div className="mt-4 grid gap-2 sm:grid-cols-4">
            {STAGE_LABELS.map((label, i) => (
              <div
                key={label}
                className={`flex items-center gap-2 rounded-lg border px-3 py-2.5 font-mono text-[11px] ${
                  stage > i
                    ? "border-low/40 bg-low/5 text-low"
                    : stage === i
                      ? "ts-running border-moderate/50 bg-moderate/5 text-moderate"
                      : "border-edge text-dim"
                }`}
              >
                <span>{stage > i ? "✓" : stage === i ? "◌" : "·"}</span>
                {label}
              </div>
            ))}
          </div>
        )}

        {error && (
          <div
            className={`mt-4 rounded-lg border px-4 py-3 font-mono text-xs ${
              quotaExceeded
                ? "border-high/40 bg-high/10 text-high"
                : "border-critical/40 bg-critical/10 text-critical"
            }`}
          >
            {error}
            {quotaExceeded && (
              <button
                onClick={() => {
                  setPaywall(true);
                }}
                className="ml-3 underline underline-offset-2 hover:text-ink"
              >
                View plans →
              </button>
            )}
          </div>
        )}

        {cached && result && (
          <p className="mt-3 font-mono text-[10px] text-dim">
            Served from cache (90s TTL) — no scan credit consumed.
          </p>
        )}

        {recent.length > 0 && (
          <div className="mt-5 border-t border-edge pt-4">
            <p className="font-mono text-[10px] uppercase tracking-widest text-dim">Recent sniffs</p>
            <div className="ts-scroll mt-2 flex gap-2 overflow-x-auto pb-1">
              {recent.map((r) => (
                <button
                  key={`${r.address}-${r.at}`}
                  onClick={() => {
                    setAddress(r.address);
                    setChain(r.chain);
                  }}
                  className="flex shrink-0 items-center gap-2 rounded-lg border border-edge bg-void/60 px-3 py-2 transition-colors hover:border-moderate/60"
                >
                  <span className="font-mono text-sm font-bold" style={{ color: r.color }}>
                    {r.score}
                  </span>
                  <span className="max-w-32 truncate font-mono text-[10px] text-dim">
                    {r.address.slice(0, 6)}…{r.address.slice(-4)} · {r.chainLabel}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}
      </section>

      <div ref={dashboardRef}>
        {result && (
          <section className="mt-10">
            <AuditDashboard
              data={result}
              onUpgrade={() => {
                setPaywallReason("Raw JSON file export and unlimited scans are part of TrapSniffr Pro.");
                setPaywall(true);
              }}
            />
          </section>
        )}
      </div>

      <footer className="mt-20 border-t border-edge pt-6 text-center">
        <p className="font-mono text-[10px] leading-relaxed text-dim">
          TrapSniffr AI · Deterministic 0–100 risk scoring across 10+ chains · Data: GoPlus Security v1,
          RugCheck, DexScreener · Briefings by OpenRouter free models
        </p>
        <p className="mt-2 font-mono text-[10px] text-dim/70">
          Not financial advice. Always verify on-chain data yourself before trading.
        </p>
      </footer>

      <OnboardingModal open={onboarding} onClose={closeOnboarding} />
      <PaywallModal
        open={paywall}
        onClose={() => setPaywall(false)}
        reason={paywallReason}
      />
    </main>
  );
}
