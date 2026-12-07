export type RiskTier = "LOW" | "MODERATE" | "HIGH" | "CRITICAL";

export type Confidence = "HIGH" | "MEDIUM" | "LOW";

export type VetoCode =
  | "CONFIRMED_SELL_REVERT"
  | "EXTREME_SELL_TAX_90_PLUS"
  | "UNLOCKED_LP_WITH_ACTIVE_MINT"
  | "UNVERIFIED_EVM_SOURCE";

export type DeployerRugHistory = "none" | "unknown" | "confirmed_rug";

export interface Veto {
  code: VetoCode;
  floor: number;
  detail: string;
}

export interface RiskAssessment {
  riskScore: number;
  tier: RiskTier;
  confidence: Confidence;
  subScores: {
    honeypot: number;
    rugPull: number;
    behavioralMarket: number;
  };
  coveragePenalty: number;
  missingCheckCount: number;
  vetoes: Veto[];
  rawScore: number;
}

export interface AuditChecks {
  honeypot: boolean;
  rugPull: boolean;
  market: boolean;
}

export interface AuditSignals {
  chain: string;
  address: string;
  sources: string[];
  notes: string[];

  // HoneypotAgent
  sellReverts: boolean | null;
  effectiveSellTaxPct: number | null;
  maxMutableTaxPct: number | null;
  hasFreezeOrDenyOrBlacklistHook: boolean | null;

  // RugPullAgent
  lpBurnedOrLockedDays: number | null;
  lpLockerTrusted: boolean | null;
  hasActiveMintAuthority: boolean | null;
  hasUnboundedOrMutableSupply: boolean | null;
  hasUnprotectedAdminOrUpgrade: boolean | null;
  top10NonLpHolderPct: number | null;
  bundledOrInsiderClusterPct: number | null;

  // MarketAgent
  deployerRugHistory: DeployerRugHistory;
  uniqueRecentSellers: number | null;
  liquidityUsd: number | null;
  fdvOrMcapUsd: number | null;

  // Source-code / contract-level
  sourceUnverifiedEvm: boolean | null;
  tokenSymbol: string | null;
  tokenName: string | null;
  holderCount: number | null;

  checks: AuditChecks;
  missingCheckCount: number;
}

export interface PlainEnglishSummary {
  headlineVerdict: string;
  bullets: string[];
  exitTakeaway: string;
  source: "openrouter" | "deterministic";
  model: string | null;
}

export type AgentStageId = "router" | "honeypot" | "rugpull" | "market" | "summary";

export interface AgentStage {
  id: AgentStageId;
  label: string;
  status: "pending" | "running" | "done" | "skipped" | "failed";
  sources: string[];
  note?: string;
}

export interface QuotaState {
  tier: "free" | "pro";
  freshScansRemaining: number;
  dailyLimit: number;
  credits: number;
  proUntil: number | null;
  source: "anonymous" | "entitlement";
}

export interface AuditResponse {
  ok: true;
  cached: boolean;
  request: {
    address: string;
    chain: string;
    chainLabel: string;
    detectedChains: string[];
  };
  signals: AuditSignals;
  assessment: RiskAssessment;
  summary: PlainEnglishSummary;
  stages: AgentStage[];
  quota: QuotaState;
  generatedAt: number;
}

export interface AuditErrorResponse {
  ok: false;
  error: string;
  code: "invalid_input" | "quota_exceeded" | "rate_limited" | "server_error";
  quota?: QuotaState;
}

export interface CheckoutResponse {
  ok: boolean;
  configured: boolean;
  url?: string;
  error?: string;
}

export interface EntitlementPayload {
  sid: string;
  plan: "pro_monthly" | "pro_annual" | "scan_pack_100";
  proUntil: number | null;
  credits: number;
  email: string | null;
  issuedAt: number;
}

export type PlanId = "pro_monthly" | "pro_annual" | "scan_pack_100";

export const PLANS: Record<
  PlanId,
  { name: string; price: string; cadence: string; blurb: string; perks: string[] }
> = {
  pro_monthly: {
    name: "TrapSniffr Pro (Monthly)",
    price: "$6.99",
    cadence: "per month",
    blurb: "Unlimited fresh scans and full raw-JSON forensics, billed monthly.",
    perks: [
      "Unlimited fresh token scans",
      "Full Raw JSON export",
      "Priority multi-agent forensics",
      "Ad-free experience",
    ],
  },
  pro_annual: {
    name: "TrapSniffr Pro (Annual)",
    price: "$49",
    cadence: "per year",
    blurb: "Everything in Pro, billed annually — two months free vs monthly.",
    perks: [
      "Unlimited fresh token scans",
      "Full Raw JSON export",
      "Priority multi-agent forensics",
      "Ad-free experience",
      "Two months free vs monthly",
    ],
  },
  scan_pack_100: {
    name: "Scan Boost Pack",
    price: "$2.49",
    cadence: "one-time",
    blurb: "+100 scan credits, never expires. Pay-as-you-go, no subscription.",
    perks: ["+100 fresh scan credits", "Never expires", "Stacks with the free daily quota"],
  },
};
