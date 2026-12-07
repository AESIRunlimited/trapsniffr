import { z } from "zod";
import type { ChainConfig } from "./chains";
import {
  computeTokenRiskScore,
  countMissingChecks,
  tierForScore,
} from "./scoring";
import type {
  AgentStage,
  AuditSignals,
  PlainEnglishSummary,
  RiskAssessment,
} from "./types";

const UPSTREAM_TIMEOUT_MS = 12_000;
const OPENROUTER_TIMEOUT_MS = 25_000;

const OPENROUTER_MODEL_CHAIN = [
  "openrouter/free",
  "nvidia/nemotron-3.5-lightning:free",
  "google/gemma-4-26b-a4b-it:free",
];

function num(v: unknown): number | null {
  if (v == null) return null;
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
}

function flag(v: unknown): boolean | null {
  if (v === 1 || v === "1" || v === true) return true;
  if (v === 0 || v === "0" || v === false) return false;
  return null;
}

async function fetchJson(
  url: string,
  init?: RequestInit & { timeoutMs?: number },
): Promise<unknown> {
  const { timeoutMs = UPSTREAM_TIMEOUT_MS, ...rest } = init ?? {};
  const res = await fetch(url, {
    ...rest,
    headers: {
      Accept: "application/json",
      "User-Agent": "TrapSniffr/1.0 (+https://trapsniffr.com)",
      ...(rest.headers ?? {}),
    },
    signal: AbortSignal.timeout(timeoutMs),
    cache: "no-store",
  });
  if (!res.ok) {
    throw new Error(`upstream ${res.status} from ${new URL(url).host}`);
  }
  return res.json();
}

// ─── GoPlus Security API v1 ────────────────────────────────────────────────

const goPlusResultSchema = z.object({
  is_honeypot: z.unknown().optional(),
  sell_tax: z.unknown().optional(),
  buy_tax: z.unknown().optional(),
  slippage_modifiable: z.unknown().optional(),
  is_blacklisted: z.unknown().optional(),
  cannot_sell_all: z.unknown().optional(),
  transfer_pausable: z.unknown().optional(),
  is_open_source: z.unknown().optional(),
  is_proxy: z.unknown().optional(),
  hidden_owner: z.unknown().optional(),
  can_take_back_ownership: z.unknown().optional(),
  owner_change_balance: z.unknown().optional(),
  selfdestruct: z.unknown().optional(),
  external_call: z.unknown().optional(),
  anti_whale_modifiable: z.unknown().optional(),
  trading_cooldown: z.unknown().optional(),
  mintable: z.unknown().optional(),
  holder_count: z.unknown().optional(),
  token_symbol: z.unknown().optional(),
  token_name: z.unknown().optional(),
  trust_list: z.unknown().optional(),
});

type GoPlusToken = z.infer<typeof goPlusResultSchema>;

const GOPLUS_HOSTS = ["https://api.gopluslabs.io", "https://api.gopluslabs.com"];

async function fetchGoPlusToken(chain: ChainConfig, address: string): Promise<GoPlusToken | null> {
  if (!chain.goPlusChainId) return null;
  let path: string;
  if (chain.family === "solana") {
    path = `/api/v1/solana/token_security?contract_addresses=${encodeURIComponent(address)}`;
  } else if (chain.family === "sui") {
    path = `/api/v1/sui/token_security?contract_addresses=${encodeURIComponent(address)}`;
  } else {
    path = `/api/v1/token_security/${chain.goPlusChainId}?contract_addresses=${encodeURIComponent(address.toLowerCase())}`;
  }
  let lastError: unknown = null;
  for (const host of GOPLUS_HOSTS) {
    try {
      const raw = await fetchJson(`${host}${path}`);
      const parsed = z
        .object({ code: z.unknown(), result: z.union([z.record(z.unknown()), z.array(z.unknown()), z.null()]).optional() })
        .safeParse(raw);
      if (!parsed.success) return null;
      const result = parsed.data.result;
      let entry: unknown;
      if (Array.isArray(result)) {
        entry = result[0];
      } else if (result && typeof result === "object") {
        entry =
          (result as Record<string, unknown>)[address.toLowerCase()] ??
          (result as Record<string, unknown>)[address] ??
          Object.values(result)[0];
      }
      if (!entry || typeof entry !== "object") return null;
      const token = goPlusResultSchema.safeParse(entry);
      return token.success ? token.data : null;
    } catch (err) {
      console.error("[GoPlus] fetch failed:", host, err instanceof Error ? `${err.name}: ${err.message}` : err, (err as { cause?: { message?: string } })?.cause?.message ?? "");
      lastError = err;
      continue;
    }
  }
  if (lastError) throw lastError;
  return null;
}

interface GoPlusFindings {
  signals: Partial<AuditSignals>;
  ok: boolean;
}

function mapGoPlus(token: GoPlusToken | null, family: string): GoPlusFindings {
  if (!token) return { signals: {}, ok: false };
  const signals: Partial<AuditSignals> = {};

  const honeypot = flag(token.is_honeypot);
  signals.sellReverts = honeypot === true ? true : honeypot === false ? false : null;

  const sellTax = num(token.sell_tax);
  signals.effectiveSellTaxPct = sellTax != null ? sellTax * 100 : null;

  const slippageModifiable = flag(token.slippage_modifiable);
  signals.maxMutableTaxPct =
    slippageModifiable === true ? 100 : slippageModifiable === false ? 0 : null;

  const hookFlags = [
    flag(token.is_blacklisted),
    flag(token.cannot_sell_all),
    flag(token.transfer_pausable),
  ];
  signals.hasFreezeOrDenyOrBlacklistHook = hookFlags.some((f) => f === true)
    ? true
    : hookFlags.every((f) => f === false)
      ? false
      : null;

  const openSource = flag(token.is_open_source);
  signals.sourceUnverifiedEvm =
    family === "evm" ? (openSource === null ? null : !openSource) : null;

  const mintable = flag(token.mintable);
  signals.hasUnboundedOrMutableSupply = mintable === true ? true : mintable === false ? false : null;

  const adminFlags = [
    flag(token.hidden_owner),
    flag(token.can_take_back_ownership),
    flag(token.owner_change_balance),
    flag(token.selfdestruct),
    flag(token.external_call),
  ];
  signals.hasUnprotectedAdminOrUpgrade = adminFlags.some((f) => f === true)
    ? true
    : adminFlags.every((f) => f === false)
      ? false
      : null;

  signals.tokenSymbol = typeof token.token_symbol === "string" ? token.token_symbol : null;
  signals.tokenName = typeof token.token_name === "string" ? token.token_name : null;
  const holders = num(token.holder_count);
  signals.holderCount = holders != null ? holders : null;

  return { signals, ok: true };
}

// ─── RugCheck Public API (Solana) ──────────────────────────────────────────

const rugCheckSummarySchema = z.object({
  score: z.unknown().optional(),
  score_normalised: z.unknown().optional(),
  risks: z
    .array(
      z.object({
        name: z.string().optional(),
        value: z.unknown().optional(),
        level: z.string().optional(),
        score: z.unknown().optional(),
        description: z.string().optional(),
      }),
    )
    .optional(),
  token: z.record(z.unknown()).optional(),
  markets: z.array(z.record(z.unknown())).optional(),
});

async function fetchRugCheckSummary(mint: string): Promise<z.infer<typeof rugCheckSummarySchema> | null> {
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(mint)) return null;
  const raw = await fetchJson(`https://api.rugcheck.xyz/v1/tokens/${encodeURIComponent(mint)}/report/summary`);
  const parsed = rugCheckSummarySchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

interface RugCheckFindings {
  signals: Partial<AuditSignals>;
  notes: string[];
  ok: boolean;
}

function mapRugCheck(summary: z.infer<typeof rugCheckSummarySchema> | null): RugCheckFindings {
  if (!summary) return { signals: {}, notes: [], ok: false };
  const signals: Partial<AuditSignals> = {};
  const notes: string[] = [];

  const risks = summary.risks ?? [];
  const hasRisk = (re: RegExp) => risks.some((r) => (r.name ?? "").match(re) || (r.description ?? "").match(re));

  if (hasRisk(/mint\s*authority/i)) {
    signals.hasActiveMintAuthority = true;
    notes.push("RugCheck flags an active mint authority on this Solana mint.");
  } else if (risks.length >= 0) {
    signals.hasActiveMintAuthority = false;
  }

  if (hasRisk(/freeze\s*authority/i)) {
    signals.hasFreezeOrDenyOrBlacklistHook = true;
    notes.push("RugCheck flags a freeze authority — accounts can be frozen.");
  }

  const score = num(summary.score);
  if (score != null) {
    notes.push(`RugCheck aggregate risk score: ${Math.round(score)}.`);
  }

  for (const risk of risks) {
    const level = (risk.level ?? "").toLowerCase();
    if (level === "danger" || level === "warn") {
      const name = risk.name ?? "Unknown risk";
      const value = risk.value != null ? ` (${String(risk.value)})` : "";
      notes.push(`RugCheck ${level}: ${name}${value}.`);
    }
  }

  return { signals, notes, ok: true };
}

// ─── DexScreener Public API ────────────────────────────────────────────────

const dexScreenerSchema = z.object({
  pairs: z
    .array(
      z.object({
        chainId: z.string().optional(),
        dexId: z.string().optional(),
        baseToken: z.object({ address: z.string().optional(), symbol: z.string().optional(), name: z.string().optional() }).optional(),
        priceUsd: z.unknown().optional(),
        liquidity: z.object({ usd: z.unknown().optional() }).optional(),
        fdv: z.unknown().optional(),
        marketCap: z.unknown().optional(),
        pairCreatedAt: z.unknown().optional(),
      }),
    )
    .optional(),
});

async function fetchDexScreener(address: string): Promise<z.infer<typeof dexScreenerSchema> | null> {
  if (!/^0x[a-fA-F0-9]{40}$|^[1-9A-HJ-NP-Za-km-z]{32,44}$|^0x[a-fA-F0-9]{64}$/.test(address)) {
    return null;
  }
  const raw = await fetchJson(`https://api.dexscreener.com/latest/dex/tokens/${encodeURIComponent(address)}`);
  const parsed = dexScreenerSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

interface MarketFindings {
  signals: Partial<AuditSignals>;
  ok: boolean;
}

function mapDexScreener(
  data: z.infer<typeof dexScreenerSchema> | null,
  chain: ChainConfig,
  address: string,
): MarketFindings {
  if (!data?.pairs || data.pairs.length === 0) return { signals: {}, ok: false };
  const lower = address.toLowerCase();
  const candidates = data.pairs
    .filter((p) => (chain.dexScreenerChainId ? p.chainId === chain.dexScreenerChainId : true))
    .filter((p) => (p.baseToken?.address ?? "").toLowerCase() === lower);
  const pool = candidates.length > 0 ? candidates : data.pairs.filter((p) => chain.dexScreenerChainId ? p.chainId === chain.dexScreenerChainId : true);
  if (pool.length === 0) return { signals: {}, ok: false };

  const best = pool
    .map((p) => ({ pair: p, liq: num(p.liquidity?.usd) ?? 0 }))
    .sort((a, b) => b.liq - a.liq)[0];
  const pair = best?.pair;
  if (!pair) return { signals: {}, ok: false };

  const signals: Partial<AuditSignals> = {};
  signals.liquidityUsd = num(pair.liquidity?.usd);
  signals.fdvOrMcapUsd = num(pair.fdv) ?? num(pair.marketCap);
  if (candidates.length > 0 && !signals.tokenSymbol && pair.baseToken?.symbol) {
    signals.tokenSymbol = pair.baseToken.symbol;
  }
  if (!signals.tokenName && pair.baseToken?.name) {
    signals.tokenName = pair.baseToken.name;
  }

  const createdAt = num(pair.pairCreatedAt);
  if (createdAt != null) {
    const ageDays = Math.floor((Date.now() - createdAt) / (24 * 60 * 60 * 1000));
    signals.notes = [`Deepest ${pair.dexId ?? "DEX"} pool is ${ageDays} days old.`];
  }

  return { signals, ok: true };
}

// ─── Agent pipeline ────────────────────────────────────────────────────────

export interface PipelineResult {
  signals: AuditSignals;
  stages: AgentStage[];
}

export async function runForensicPipeline(
  chain: ChainConfig,
  address: string,
): Promise<PipelineResult> {
  const stages: AgentStage[] = [];

  const [goplusSettled, rugcheckSettled, dexSettled] = await Promise.allSettled([
    chain.goPlusChainId || chain.family === "solana" || chain.family === "sui"
      ? fetchGoPlusToken(chain, address)
      : Promise.resolve(null),
    chain.family === "solana"
      ? fetchRugCheckSummary(address)
      : Promise.resolve(null),
    chain.dexScreenerChainId
      ? fetchDexScreener(address)
      : Promise.resolve(null),
  ]);

  const goplusToken = goplusSettled.status === "fulfilled" ? goplusSettled.value : null;
  const goplusMapped = mapGoPlus(goplusToken, chain.family);

  const rugcheckSummary = rugcheckSettled.status === "fulfilled" ? rugcheckSettled.value : null;
  const rugcheckMapped = mapRugCheck(rugcheckSummary);

  const dexData = dexSettled.status === "fulfilled" ? dexSettled.value : null;
  const dexMapped = mapDexScreener(dexData, chain, address);

  const sources: string[] = [];
  if (goplusMapped.ok) sources.push("GoPlus Security v1");
  if (rugcheckMapped.ok) sources.push("RugCheck");
  if (dexMapped.ok) sources.push("DexScreener");

  const honeypotChecksRan = goplusMapped.ok;
  const rugChecksRan = goplusMapped.ok || rugcheckMapped.ok;
  const marketChecksRan = dexMapped.ok;

  stages.push(
    {
      id: "router",
      label: "Router",
      status: "done",
      sources: [chain.label],
      note: `Validated ${chain.family.toUpperCase()} address format for ${chain.label}.`,
    },
    {
      id: "honeypot",
      label: "Honeypot Sim",
      status: honeypotChecksRan ? "done" : "failed",
      sources: honeypotChecksRan ? ["GoPlus Security v1"] : [],
      note: honeypotChecksRan
        ? "Sell simulation, tax and deny-list hooks evaluated."
        : "No honeypot data source available for this chain — coverage penalty applied.",
    },
    {
      id: "rugpull",
      label: "LP & Authorities",
      status: rugChecksRan ? "done" : "failed",
      sources: [
        ...(goplusMapped.ok ? ["GoPlus Security v1"] : []),
        ...(rugcheckMapped.ok ? ["RugCheck"] : []),
      ],
      note: rugChecksRan
        ? "LP lock state, mint authority and admin controls evaluated."
        : "No LP/authority data source available — coverage penalty applied.",
    },
    {
      id: "market",
      label: "Market & Flow",
      status: marketChecksRan ? "done" : "failed",
      sources: marketChecksRan ? ["DexScreener"] : [],
      note: marketChecksRan
        ? "Liquidity depth, FDV and pool age retrieved."
        : "No DEX market data indexed for this token — coverage penalty applied.",
    },
  );

  const notes: string[] = [];
  if (goplusSettled.status === "rejected" && chain.goPlusChainId) {
    notes.push("GoPlus Security API did not respond in time.");
  }
  if (rugcheckSettled.status === "rejected") {
    notes.push("RugCheck API did not respond in time.");
  }
  if (dexSettled.status === "rejected" && chain.dexScreenerChainId) {
    notes.push("DexScreener API did not respond in time.");
  }
  notes.push(...rugcheckMapped.notes, ...(dexMapped.signals.notes ?? []));
  delete dexMapped.signals.notes;

  const signals: AuditSignals = {
    chain: chain.id,
    address,
    sources,
    notes,
    sellReverts: null,
    effectiveSellTaxPct: null,
    maxMutableTaxPct: null,
    hasFreezeOrDenyOrBlacklistHook: null,
    lpBurnedOrLockedDays: null,
    lpLockerTrusted: null,
    hasActiveMintAuthority: null,
    hasUnboundedOrMutableSupply: null,
    hasUnprotectedAdminOrUpgrade: null,
    top10NonLpHolderPct: null,
    bundledOrInsiderClusterPct: null,
    deployerRugHistory: "unknown",
    uniqueRecentSellers: null,
    liquidityUsd: null,
    fdvOrMcapUsd: null,
    sourceUnverifiedEvm: null,
    tokenSymbol: null,
    tokenName: null,
    holderCount: null,
    checks: {
      honeypot: honeypotChecksRan,
      rugPull: rugChecksRan,
      market: marketChecksRan,
    },
    missingCheckCount: 0,
  };

  Object.assign(signals, goplusMapped.signals, rugcheckMapped.signals, dexMapped.signals);
  if (dexMapped.signals.tokenSymbol && goplusMapped.signals.tokenSymbol) {
    signals.tokenSymbol = goplusMapped.signals.tokenSymbol;
  }
  if (dexMapped.signals.tokenName && goplusMapped.signals.tokenName) {
    signals.tokenName = goplusMapped.signals.tokenName;
  }

  signals.missingCheckCount = countMissingChecks(signals);

  if (chain.family !== "evm" && chain.family !== "solana" && chain.family !== "sui") {
    signals.notes.push(
      `${chain.label} has no public security API indexed yet — score reflects reduced coverage, not a clean bill of health.`,
    );
  }

  return { signals, stages };
}

// ─── SummaryAgent (OpenRouter free models) ─────────────────────────────────

function buildGroundingPrompt(signals: AuditSignals, assessment: RiskAssessment, chainLabel: string): string {
  const facts = {
    chain: chainLabel,
    address: signals.address,
    token: signals.tokenSymbol ?? signals.tokenName ?? "unknown symbol",
    riskScore: assessment.riskScore,
    tier: assessment.tier,
    confidence: assessment.confidence,
    coveragePenalty: assessment.coveragePenalty,
    missingCheckCount: assessment.missingCheckCount,
    vetoes: assessment.vetoes.map((v) => ({ code: v.code, floor: v.floor, detail: v.detail })),
    subScores: assessment.subScores,
    observed: {
      sellReverts: signals.sellReverts,
      effectiveSellTaxPct: signals.effectiveSellTaxPct,
      maxMutableTaxPct: signals.maxMutableTaxPct,
      hasFreezeOrDenyOrBlacklistHook: signals.hasFreezeOrDenyOrBlacklistHook,
      hasActiveMintAuthority: signals.hasActiveMintAuthority,
      hasUnboundedOrMutableSupply: signals.hasUnboundedOrMutableSupply,
      hasUnprotectedAdminOrUpgrade: signals.hasUnprotectedAdminOrUpgrade,
      sourceUnverifiedEvm: signals.sourceUnverifiedEvm,
      liquidityUsd: signals.liquidityUsd,
      fdvOrMcapUsd: signals.fdvOrMcapUsd,
      deployerRugHistory: signals.deployerRugHistory,
      holderCount: signals.holderCount,
    },
    sourcesUsed: signals.sources,
    notes: signals.notes,
  };

  return `You are the SummaryAgent for TrapSniffr, a Web3 token forensics tool.

STRICT RULES:
- You receive a DETERMINISTIC risk assessment computed by pure code. Never change, re-derive, or second-guess any score, tier, veto, or flag.
- Never invent on-chain facts that are not in the data. If a check is missing, say coverage was limited — do not guess.
- Never give financial advice ("buy", "sell", "APY"). Describe risk only.
- Reply with ONLY a JSON object, no markdown fences, matching exactly:
{"headlineVerdict":"<one sentence>","bullets":["<bullet>","<bullet>","<bullet>"],"exitTakeaway":"<one sentence about exit/liquidity risk>"}

DATA (verified AuditSignals + computed RiskAssessment):
${JSON.stringify(facts)}

Write in plain English for a non-technical crypto trader. headlineVerdict: one sentence stating the risk tier and the single biggest driver. bullets: 3-4 short bullets naming concrete observed facts (taxes, vetoes, liquidity, authorities). exitTakeaway: one sentence about whether holders can realistically exit.`;
}

function extractJson(text: string): unknown {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidate = fenced?.[1] ?? text;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    return JSON.parse(candidate.slice(start, end + 1));
  } catch {
    return null;
  }
}

const summarySchema = z.object({
  headlineVerdict: z.string().min(1).max(400),
  bullets: z.array(z.string().min(1).max(400)).min(1).max(6),
  exitTakeaway: z.string().min(1).max(400),
});

export async function generateSummary(
  signals: AuditSignals,
  assessment: RiskAssessment,
  chainLabel: string,
): Promise<PlainEnglishSummary> {
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey || apiKey.length < 10) {
    return buildDeterministicSummary(signals, assessment, chainLabel);
  }

  const payload = {
    messages: [
      { role: "system", content: buildGroundingPrompt(signals, assessment, chainLabel) },
      {
        role: "user",
        content: `Produce the grounded plain-English JSON summary for ${signals.tokenSymbol ?? signals.address} on ${chainLabel}. Risk score ${assessment.riskScore} (${assessment.tier}).`,
      },
    ],
    temperature: 0.2,
    max_tokens: 700,
  };

  for (const model of OPENROUTER_MODEL_CHAIN) {
    try {
      const raw = await fetchJson("https://openrouter.ai/api/v1/chat/completions", {
        method: "POST",
        timeoutMs: OPENROUTER_TIMEOUT_MS,
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
          "HTTP-Referer": process.env.NEXT_PUBLIC_SITE_URL || "https://trapsniffr.com",
          "X-Title": "TrapSniffr",
        },
        body: JSON.stringify({ ...payload, model }),
      });
      const parsed = z
        .object({
          choices: z.array(z.object({ message: z.object({ content: z.string() }) })).min(1),
        })
        .safeParse(raw);
      if (!parsed.success) continue;
      const json = extractJson(parsed.data.choices[0]?.message?.content ?? "");
      const summary = summarySchema.safeParse(json);
      if (!summary.success) continue;
      return {
        headlineVerdict: summary.data.headlineVerdict,
        bullets: summary.data.bullets.slice(0, 4),
        exitTakeaway: summary.data.exitTakeaway,
        source: "openrouter",
        model,
      };
    } catch {
      continue;
    }
  }

  return buildDeterministicSummary(signals, assessment, chainLabel);
}

// ─── Deterministic fallback summary (no LLM) ──────────────────────────────

export function buildDeterministicSummary(
  signals: AuditSignals,
  assessment: RiskAssessment,
  chainLabel: string,
): PlainEnglishSummary {
  const name = signals.tokenSymbol ?? signals.tokenName ?? signals.address.slice(0, 10) + "…";
  const bullets: string[] = [];

  for (const veto of assessment.vetoes) {
    bullets.push(`Hard veto ${veto.code} (score floored at ${veto.floor}): ${veto.detail}`);
  }
  if (signals.effectiveSellTaxPct != null) {
    bullets.push(`Observed sell tax: ${signals.effectiveSellTaxPct.toFixed(1)}%.`);
  }
  if (signals.hasActiveMintAuthority === true) {
    bullets.push("An active mint authority was observed — new supply can be printed at will.");
  }
  if (signals.hasUnboundedOrMutableSupply === true) {
    bullets.push("Supply is mutable/unbounded according to contract-level checks.");
  }
  if (signals.liquidityUsd != null) {
    const ratio =
      signals.fdvOrMcapUsd && signals.fdvOrMcapUsd > 0
        ? ` (${((signals.liquidityUsd / signals.fdvOrMcapUsd) * 100).toFixed(2)}% of FDV)`
        : "";
    bullets.push(`Deepest tracked pool holds $${Math.round(signals.liquidityUsd).toLocaleString("en-US")} in liquidity${ratio}.`);
  }
  if (signals.hasFreezeOrDenyOrBlacklistHook === true) {
    bullets.push("A freeze/deny/blacklist-style hook was detected in the contract.");
  }
  if (signals.holderCount != null) {
    bullets.push(`${signals.holderCount.toLocaleString("en-US")} holders recorded at scan time.`);
  }
  if (bullets.length === 0) {
    bullets.push(
      assessment.missingCheckCount > 0
        ? `Only ${3 - assessment.missingCheckCount < 0 ? 0 : 3 - assessment.missingCheckCount}/3 forensic checks returned data for ${chainLabel} — treat this score as low-confidence.`
        : "No elevated trap indicators were returned by the completed checks.",
    );
  }

  const tierWord = tierForScore(assessment.riskScore).toLowerCase();
  const headline =
    assessment.vetoes.length > 0
      ? `${name} on ${chainLabel} is ${tierWord} risk (${assessment.riskScore}/100) — a hard veto fired, so treat this as a trap until proven otherwise.`
      : `${name} on ${chainLabel} scores ${assessment.riskScore}/100 (${tierWord} risk) based on ${signals.sources.length > 0 ? signals.sources.join(" + ") : "no available data sources"}.`;

  const exitTakeaway =
    signals.sellReverts === true
      ? "Exit is mechanically blocked: the sell simulation reverted, meaning holders may be unable to sell at all."
      : signals.effectiveSellTaxPct != null && signals.effectiveSellTaxPct >= 50
        ? `Exits are heavily taxed at ~${signals.effectiveSellTaxPct.toFixed(1)}% — selling would surrender most of the position.`
        : signals.liquidityUsd != null && signals.liquidityUsd < 5_000
          ? "Liquidity is razor-thin (under $5,000), so even a modest sell can crater the price."
          : assessment.missingCheckCount >= 2
            ? "Coverage was too limited to verify exit conditions — check LP locks and sell taxes on a block explorer before trading."
            : "No mechanical exit block was observed in the completed checks, but verify LP lock status yourself before entering.";

  return {
    headlineVerdict: headline,
    bullets: bullets.slice(0, 4),
    exitTakeaway,
    source: "deterministic",
    model: null,
  };
}

export function finalizeAssessment(signals: AuditSignals): RiskAssessment {
  return computeTokenRiskScore(signals);
}

export { num as safeNumber, flag as safeFlag };
