import type {
  AuditSignals,
  Confidence,
  RiskAssessment,
  RiskTier,
  Veto,
} from "./types";

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function tierForScore(score: number): RiskTier {
  if (score <= 24) return "LOW";
  if (score <= 49) return "MODERATE";
  if (score <= 74) return "HIGH";
  return "CRITICAL";
}

export function confidenceForMissing(missingCheckCount: number): Confidence {
  if (missingCheckCount <= 0) return "HIGH";
  if (missingCheckCount <= 2) return "MEDIUM";
  return "LOW";
}

export const TIER_ACCENTS: Record<RiskTier, { color: string; label: string }> = {
  LOW: { color: "#00FF94", label: "LOW RISK" },
  MODERATE: { color: "#00E5FF", label: "MODERATE RISK" },
  HIGH: { color: "#FFB800", label: "HIGH RISK" },
  CRITICAL: { color: "#FF2A6D", label: "CRITICAL RISK" },
};

function scoreHoneypot(signals: AuditSignals, vetoes: Veto[]): number {
  let h = 0;

  if (signals.sellReverts === true) {
    h += 40;
    vetoes.push({
      code: "CONFIRMED_SELL_REVERT",
      floor: 95,
      detail: "Sell simulation reverted — holders cannot exit this position.",
    });
  }

  if (signals.effectiveSellTaxPct != null && Number.isFinite(signals.effectiveSellTaxPct)) {
    h += clamp(signals.effectiveSellTaxPct / 50, 0, 1) * 25;
    if (signals.effectiveSellTaxPct >= 90) {
      vetoes.push({
        code: "EXTREME_SELL_TAX_90_PLUS",
        floor: 95,
        detail: `Effective sell tax is ${signals.effectiveSellTaxPct.toFixed(1)}% — exits are economically sealed.`,
      });
    }
  }

  if (signals.maxMutableTaxPct != null && Number.isFinite(signals.maxMutableTaxPct)) {
    if (signals.maxMutableTaxPct > 15) h += 15;
    else if (signals.maxMutableTaxPct > 5) h += 7.5;
  }

  if (signals.hasFreezeOrDenyOrBlacklistHook === true) h += 20;

  return clamp(h, 0, 100);
}

function scoreRugPull(signals: AuditSignals, vetoes: Veto[]): number {
  let r = 0;
  let lpSeverity = 0;
  let mintSeverity = 0;

  const lpDays = signals.lpBurnedOrLockedDays;
  if (lpDays != null && Number.isFinite(lpDays)) {
    let lpPts = 0;
    if (lpDays === -1) {
      lpPts = 0;
    } else if (lpDays <= 0) {
      lpPts = 35;
    } else if (lpDays < 30 || signals.lpLockerTrusted === false) {
      lpPts = 19.25;
    } else if (lpDays < 180) {
      lpPts = 7;
    }
    lpSeverity = lpPts / 35;
    r += lpPts;
  }

  let mintPts = 0;
  if (signals.hasActiveMintAuthority === true) {
    mintPts = 25;
  } else if (signals.hasUnboundedOrMutableSupply === true) {
    mintPts = 16.25;
  }
  mintSeverity = mintPts / 25;
  r += mintPts;

  if (lpSeverity >= 0.8 && mintSeverity >= 0.8) {
    vetoes.push({
      code: "UNLOCKED_LP_WITH_ACTIVE_MINT",
      floor: 90,
      detail: "Unlocked liquidity paired with an active mint authority — the deployer can drain the pool and print new supply.",
    });
  }

  if (signals.hasUnprotectedAdminOrUpgrade === true) r += 20;

  const top10 = signals.top10NonLpHolderPct;
  const bundled = signals.bundledOrInsiderClusterPct;
  if ((top10 != null && Number.isFinite(top10)) || (bundled != null && Number.isFinite(bundled))) {
    const top10Term = top10 != null && Number.isFinite(top10) ? clamp((top10 - 20) / 50, 0, 1) : 0;
    const bundledTerm = bundled != null && Number.isFinite(bundled) && bundled > 25 ? 0.3 : 0;
    r += clamp(top10Term + bundledTerm, 0, 1) * 20;
  }

  return clamp(r, 0, 100);
}

function scoreBehavioralMarket(signals: AuditSignals): number {
  let m = 0;

  if (signals.deployerRugHistory === "confirmed_rug") m += 40;
  else if (signals.deployerRugHistory === "unknown") m += 15;

  if (signals.uniqueRecentSellers != null && Number.isFinite(signals.uniqueRecentSellers)) {
    const sellers = signals.uniqueRecentSellers;
    if (sellers === 0) m += 30;
    else if (sellers < 3) m += 15;
  }

  const liq = signals.liquidityUsd;
  const fdv = signals.fdvOrMcapUsd;
  if (liq != null && Number.isFinite(liq)) {
    const ratio = fdv != null && Number.isFinite(fdv) && fdv > 0 ? liq / fdv : null;
    if (liq < 5000 || (ratio != null && ratio < 0.02)) m += 30;
    else if (ratio != null && ratio < 0.08) m += 15;
  }

  return clamp(m, 0, 100);
}

export function countMissingChecks(signals: AuditSignals): number {
  return Object.values(signals.checks).filter((done) => !done).length;
}

/**
 * Deterministic 0-100 risk score. Pure function — no network, no LLM, no
 * randomness. Hard vetoes clamp the composite score to their floor.
 */
export function computeTokenRiskScore(signals: AuditSignals): RiskAssessment {
  const vetoes: Veto[] = [];

  const honeypot = scoreHoneypot(signals, vetoes);
  const rugPull = scoreRugPull(signals, vetoes);
  const behavioralMarket = scoreBehavioralMarket(signals);

  if (signals.sourceUnverifiedEvm === true) {
    vetoes.push({
      code: "UNVERIFIED_EVM_SOURCE",
      floor: 75,
      detail: "EVM contract source code is unverified — bytecode cannot be audited for hidden traps.",
    });
  }

  const missingCheckCount = countMissingChecks(signals);
  const coveragePenalty = clamp(missingCheckCount * 2, 0, 10);

  const rawScore =
    0.4 * honeypot + 0.4 * rugPull + 0.2 * behavioralMarket + coveragePenalty;

  const vetoFloor = vetoes.length > 0 ? Math.max(...vetoes.map((v) => v.floor)) : 0;
  const riskScore = Math.min(
    100,
    Math.max(Math.round(clamp(rawScore, 0, 100)), vetoFloor),
  );

  return {
    riskScore,
    tier: tierForScore(riskScore),
    confidence: confidenceForMissing(missingCheckCount),
    subScores: {
      honeypot: Math.round(honeypot),
      rugPull: Math.round(rugPull),
      behavioralMarket: Math.round(behavioralMarket),
    },
    coveragePenalty: Math.round(coveragePenalty * 100) / 100,
    missingCheckCount,
    vetoes,
    rawScore: Math.round(rawScore * 100) / 100,
  };
}
