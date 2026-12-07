"use client";

import { useMemo, useState } from "react";
import RiskGauge from "./RiskGauge";
import { TIER_ACCENTS } from "@/lib/scoring";
import type { AuditResponse } from "@/lib/types";

const CONFIDENCE_COLORS: Record<string, string> = {
  HIGH: "#00FF94",
  MEDIUM: "#FFB800",
  LOW: "#FF2A6D",
};

function fmtUsd(v: number | null): string {
  if (v == null) return "—";
  return `$${v.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
}

function fmtBool(v: boolean | null): string {
  if (v === true) return "YES";
  if (v === false) return "NO";
  return "NO DATA";
}

function fmtBoolColor(v: boolean | null): string {
  if (v === true) return "#FF2A6D";
  if (v === false) return "#00FF94";
  return "#8B93A7";
}

function fmtPct(v: number | null): string {
  if (v == null) return "—";
  return `${v.toFixed(1)}%`;
}

function Row({ label, value, color }: { label: string; value: string; color?: string }) {
  return (
    <div className="flex items-center justify-between border-b border-edge/60 py-2.5 last:border-0">
      <span className="text-xs text-dim">{label}</span>
      <span className="font-mono text-xs font-semibold" style={{ color: color ?? "#E8ECF4" }}>
        {value}
      </span>
    </div>
  );
}

function SubScoreCard({
  title,
  weight,
  score,
  accent,
}: {
  title: string;
  weight: string;
  score: number;
  accent: string;
}) {
  return (
    <div className="ts-card p-4">
      <div className="flex items-center justify-between">
        <span className="font-mono text-[11px] uppercase tracking-widest text-dim">{title}</span>
        <span className="font-mono text-[10px] text-dim">{weight}</span>
      </div>
      <div className="mt-3 flex items-end gap-2">
        <span className="font-mono text-3xl font-bold tabular-nums" style={{ color: accent }}>
          {score}
        </span>
        <span className="mb-1 font-mono text-xs text-dim">/100</span>
      </div>
      <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-edge">
        <div
          className="h-full rounded-full transition-all duration-700"
          style={{ width: `${score}%`, background: accent, boxShadow: `0 0 8px ${accent}66` }}
        />
      </div>
    </div>
  );
}

export default function AuditDashboard({
  data,
  onUpgrade,
}: {
  data: AuditResponse;
  onUpgrade: () => void;
}) {
  const [tab, setTab] = useState<"honeypot" | "rugpull" | "market" | "raw">("honeypot");
  const [copied, setCopied] = useState(false);
  const { assessment, signals, summary, request } = data;
  const accent = TIER_ACCENTS[assessment.tier];

  const rawJson = useMemo(() => JSON.stringify(data, null, 2), [data]);
  const proUnlimited = data.quota.tier === "pro";

  async function copyRaw() {
    try {
      await navigator.clipboard.writeText(rawJson);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  const tabs = [
    { id: "honeypot" as const, label: "Honeypot Checks" },
    { id: "rugpull" as const, label: "Rug Pull & LP" },
    { id: "market" as const, label: "Holders & Market" },
    { id: "raw" as const, label: "Raw JSON" },
  ];

  return (
    <div className="ts-fade-up space-y-5">
      <div className="grid gap-5 lg:grid-cols-[280px_1fr]">
        <div className="ts-card flex flex-col items-center p-6">
          <RiskGauge score={assessment.riskScore} tier={assessment.tier} />
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
            <span
              className="rounded-full border px-3 py-1 font-mono text-[10px] font-bold tracking-widest"
              style={{
                color: CONFIDENCE_COLORS[assessment.confidence],
                borderColor: `${CONFIDENCE_COLORS[assessment.confidence]}55`,
                background: `${CONFIDENCE_COLORS[assessment.confidence]}14`,
              }}
            >
              CONFIDENCE: {assessment.confidence}
            </span>
            <span className="rounded-full border border-edge px-3 py-1 font-mono text-[10px] tracking-widest text-dim">
              {request.chainLabel.toUpperCase()}
            </span>
          </div>
          <p className="mt-3 break-all text-center font-mono text-[10px] text-dim">{request.address}</p>
          <p className="mt-2 text-center font-mono text-[10px] text-dim">
            raw {assessment.rawScore} + coverage {assessment.coveragePenalty} · {assessment.missingCheckCount} missing check(s)
          </p>
        </div>

        <div className="space-y-4">
          {assessment.vetoes.length > 0 && (
            <div className="space-y-2">
              {assessment.vetoes.map((veto) => (
                <div
                  key={veto.code}
                  className="rounded-lg border border-critical/50 bg-critical/10 px-4 py-3"
                >
                  <div className="flex items-center gap-2">
                    <span className="text-critical">⛔</span>
                    <span className="font-mono text-xs font-bold tracking-wider text-critical">
                      HARD VETO · {veto.code} · SCORE FLOORED AT {veto.floor}
                    </span>
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-ink/90">{veto.detail}</p>
                </div>
              ))}
            </div>
          )}

          <div className="ts-card p-5">
            <div className="flex items-center justify-between">
              <h3 className="font-mono text-[11px] font-bold uppercase tracking-[0.2em] text-moderate">
                Plain-English Briefing
              </h3>
              <span className="rounded-full border border-edge px-2 py-0.5 font-mono text-[9px] uppercase tracking-widest text-dim">
                {summary.source === "openrouter" ? `AI · ${summary.model}` : "Deterministic Engine"}
              </span>
            </div>
            <p className="mt-3 text-base font-semibold leading-snug text-ink">{summary.headlineVerdict}</p>
            <ul className="mt-3 space-y-2">
              {summary.bullets.map((b, i) => (
                <li key={i} className="flex items-start gap-2 text-sm leading-relaxed text-dim">
                  <span style={{ color: accent.color }}>▸</span>
                  {b}
                </li>
              ))}
            </ul>
            <p className="mt-4 border-t border-edge pt-3 text-sm italic leading-relaxed text-ink/85">
              {summary.exitTakeaway}
            </p>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <SubScoreCard title="Honeypot" weight="40%" score={assessment.subScores.honeypot} accent="#FF2A6D" />
            <SubScoreCard title="Rug Pull" weight="40%" score={assessment.subScores.rugPull} accent="#FFB800" />
            <SubScoreCard title="Market & Flow" weight="20%" score={assessment.subScores.behavioralMarket} accent="#00E5FF" />
          </div>
        </div>
      </div>

      <div className="ts-card overflow-hidden">
        <div className="flex flex-wrap items-center gap-1 border-b border-edge px-2 pt-2">
          {tabs.map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`rounded-t-md px-4 py-2 font-mono text-xs transition-colors ${
                tab === t.id
                  ? "border-b-2 border-moderate bg-surface text-moderate"
                  : "border-b-2 border-transparent text-dim hover:text-ink"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="p-5">
          {tab === "honeypot" && (
            <div>
              <Row label="Sell simulation reverts (honeypot)" value={fmtBool(signals.sellReverts)} color={fmtBoolColor(signals.sellReverts)} />
              <Row label="Effective sell tax" value={fmtPct(signals.effectiveSellTaxPct)} color={(signals.effectiveSellTaxPct ?? 0) >= 50 ? "#FF2A6D" : "#00FF94"} />
              <Row
                label="Max mutable tax (owner can raise to)"
                value={signals.maxMutableTaxPct == null ? "NO DATA" : signals.maxMutableTaxPct >= 100 ? "UNCAPPED" : fmtPct(signals.maxMutableTaxPct)}
                color={(signals.maxMutableTaxPct ?? 0) > 15 ? "#FFB800" : "#00FF94"}
              />
              <Row label="Freeze / deny / blacklist hook" value={fmtBool(signals.hasFreezeOrDenyOrBlacklistHook)} color={fmtBoolColor(signals.hasFreezeOrDenyOrBlacklistHook)} />
              <Row label="Source code verified" value={signals.sourceUnverifiedEvm == null ? "NO DATA" : signals.sourceUnverifiedEvm ? "UNVERIFIED" : "VERIFIED"} color={signals.sourceUnverifiedEvm ? "#FF2A6D" : signals.sourceUnverifiedEvm === false ? "#00FF94" : "#8B93A7"} />
            </div>
          )}

          {tab === "rugpull" && (
            <div>
              <Row
                label="LP burned / locked"
                value={
                  signals.lpBurnedOrLockedDays == null
                    ? "NO DATA"
                    : signals.lpBurnedOrLockedDays === -1
                      ? "BURNED / PERMANENT"
                      : signals.lpBurnedOrLockedDays <= 0
                        ? "UNLOCKED"
                        : `${Math.round(signals.lpBurnedOrLockedDays)} days`
                }
                color={
                  signals.lpBurnedOrLockedDays == null
                    ? "#8B93A7"
                    : signals.lpBurnedOrLockedDays === -1
                      ? "#00FF94"
                      : signals.lpBurnedOrLockedDays <= 0
                        ? "#FF2A6D"
                        : signals.lpBurnedOrLockedDays < 30
                          ? "#FFB800"
                          : "#00FF94"
                }
              />
              <Row label="Locker is trusted" value={fmtBool(signals.lpLockerTrusted)} color={signals.lpLockerTrusted === false ? "#FFB800" : "#00FF94"} />
              <Row label="Active mint authority" value={fmtBool(signals.hasActiveMintAuthority)} color={fmtBoolColor(signals.hasActiveMintAuthority)} />
              <Row label="Unbounded / mutable supply" value={fmtBool(signals.hasUnboundedOrMutableSupply)} color={fmtBoolColor(signals.hasUnboundedOrMutableSupply)} />
              <Row label="Unprotected admin / upgrade control" value={fmtBool(signals.hasUnprotectedAdminOrUpgrade)} color={fmtBoolColor(signals.hasUnprotectedAdminOrUpgrade)} />
              <Row label="Top-10 non-LP holder share" value={fmtPct(signals.top10NonLpHolderPct)} color={(signals.top10NonLpHolderPct ?? 0) > 50 ? "#FF2A6D" : "#E8ECF4"} />
              <Row label="Bundled / insider cluster share" value={fmtPct(signals.bundledOrInsiderClusterPct)} color={(signals.bundledOrInsiderClusterPct ?? 0) > 25 ? "#FFB800" : "#E8ECF4"} />
            </div>
          )}

          {tab === "market" && (
            <div>
              <Row label="Token" value={`${signals.tokenSymbol ?? "?"}${signals.tokenName ? ` · ${signals.tokenName}` : ""}`} />
              <Row label="Deepest pool liquidity" value={fmtUsd(signals.liquidityUsd)} color={(signals.liquidityUsd ?? Infinity) < 5000 ? "#FF2A6D" : "#00FF94"} />
              <Row label="FDV / market cap" value={fmtUsd(signals.fdvOrMcapUsd)} />
              <Row
                label="Liquidity / FDV ratio"
                value={signals.liquidityUsd != null && signals.fdvOrMcapUsd ? `${((signals.liquidityUsd / signals.fdvOrMcapUsd) * 100).toFixed(2)}%` : "—"}
                color={signals.liquidityUsd != null && signals.fdvOrMcapUsd && signals.liquidityUsd / signals.fdvOrMcapUsd < 0.02 ? "#FF2A6D" : "#00FF94"}
              />
              <Row label="Unique recent sellers" value={signals.uniqueRecentSellers == null ? "NO DATA" : String(signals.uniqueRecentSellers)} />
              <Row
                label="Deployer rug history"
                value={signals.deployerRugHistory === "confirmed_rug" ? "CONFIRMED RUG" : signals.deployerRugHistory === "unknown" ? "UNKNOWN" : "NONE OBSERVED"}
                color={signals.deployerRugHistory === "confirmed_rug" ? "#FF2A6D" : signals.deployerRugHistory === "unknown" ? "#FFB800" : "#00FF94"}
              />
              <Row label="Holder count" value={signals.holderCount == null ? "NO DATA" : signals.holderCount.toLocaleString("en-US")} />
              {signals.notes.length > 0 && (
                <div className="mt-4 rounded-lg border border-edge bg-void/50 p-3">
                  <p className="font-mono text-[10px] uppercase tracking-widest text-dim">Source notes</p>
                  <ul className="mt-2 space-y-1">
                    {signals.notes.map((n, i) => (
                      <li key={i} className="text-xs leading-relaxed text-dim">• {n}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          {tab === "raw" && (
            <div>
              <div className="mb-3 flex items-center justify-between">
                <p className="font-mono text-[10px] text-dim">
                  {proUnlimited
                    ? "Full response JSON — Pro export enabled."
                    : "Full response JSON. Upgrade to Pro for file export; copy is always free."}
                </p>
                <div className="flex gap-2">
                  <button
                    onClick={copyRaw}
                    className="rounded-md border border-edge px-3 py-1.5 font-mono text-[11px] text-moderate transition-colors hover:border-moderate"
                  >
                    {copied ? "COPIED ✓" : "COPY JSON"}
                  </button>
                  {!proUnlimited && (
                    <button
                      onClick={onUpgrade}
                      className="rounded-md bg-moderate px-3 py-1.5 font-mono text-[11px] font-bold text-void transition-transform hover:scale-[1.03]"
                    >
                      PRO EXPORT
                    </button>
                  )}
                </div>
              </div>
              <pre className="ts-scroll max-h-96 overflow-auto rounded-lg border border-edge bg-void p-4 font-mono text-[11px] leading-relaxed text-low">
                {rawJson}
              </pre>
            </div>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-[10px] uppercase tracking-widest text-dim">Pipeline:</span>
        {data.stages.map((s) => (
          <span
            key={s.id}
            title={s.note ?? s.label}
            className={`rounded-full border px-2.5 py-1 font-mono text-[10px] ${
              s.status === "done"
                ? "border-low/40 bg-low/10 text-low"
                : "border-critical/40 bg-critical/10 text-critical"
            }`}
          >
            {s.label} · {s.status === "done" ? "OK" : "MISSING"}
          </span>
        ))}
        <span className="font-mono text-[10px] text-dim">
          sources: {signals.sources.length > 0 ? signals.sources.join(", ") : "none reachable"}
        </span>
      </div>
    </div>
  );
}
