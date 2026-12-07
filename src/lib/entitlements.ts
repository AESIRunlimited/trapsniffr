import crypto from "node:crypto";
import type { EntitlementPayload, PlanId } from "./types";

export const FREE_DAILY_SCANS = 10;
export const SCAN_PACK_CREDITS = 100;
export const SCAN_CACHE_TTL_MS = 90_000;

const DAY_MS = 24 * 60 * 60 * 1000;
const PRO_MONTHLY_MS = 35 * DAY_MS;
const PRO_ANNUAL_MS = 370 * DAY_MS;

interface SessionRecord {
  utcDay: string;
  freshScans: number;
  credits: number;
  proUntil: number | null;
}

const sessions = new Map<string, SessionRecord>();

interface WebhookFulfillment {
  plan: PlanId;
  email: string | null;
  customerId: string | null;
  amountTotal: number | null;
  currency: string | null;
  fulfilledAt: number;
}

const webhookFulfillments = new Map<string, WebhookFulfillment>();

interface CacheEntry {
  response: unknown;
  expiresAt: number;
}

const scanCache = new Map<string, CacheEntry>();

let bootSecret: string | null = null;

function bootFallbackSecret(): string {
  if (!bootSecret) {
    bootSecret = crypto.randomBytes(32).toString("hex");
  }
  return bootSecret;
}

export function entitlementSecret(): string {
  return (
    process.env.ENTITLEMENT_SECRET ||
    process.env.STRIPE_SECRET_KEY ||
    bootFallbackSecret()
  );
}

function utcDay(date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

function pruneSessions(): void {
  const today = utcDay();
  for (const [sid, rec] of sessions) {
    if (rec.utcDay !== today && (rec.credits <= 0 && (!rec.proUntil || rec.proUntil < Date.now()))) {
      sessions.delete(sid);
    }
  }
  if (sessions.size > 50_000) {
    const cutoff = Date.now() - 7 * DAY_MS;
    for (const [sid, rec] of sessions) {
      if (!rec.proUntil || rec.proUntil < cutoff) sessions.delete(sid);
    }
  }
}

export function getSessionRecord(sid: string): SessionRecord {
  let rec = sessions.get(sid);
  const today = utcDay();
  if (!rec) {
    rec = { utcDay: today, freshScans: 0, credits: 0, proUntil: null };
    sessions.set(sid, rec);
  }
  if (rec.utcDay !== today) {
    rec.utcDay = today;
    rec.freshScans = 0;
  }
  return rec;
}

export function hasUnlimitedScans(proUntil: number | null | undefined): boolean {
  return proUntil != null && proUntil > Date.now();
}

export type ConsumeResult =
  | { allowed: true; via: "pro" | "credit" | "free" }
  | { allowed: false; reason: "quota_exceeded" };

export function consumeScan(
  sid: string,
  entitlement: EntitlementPayload | null,
): ConsumeResult {
  if (entitlement && hasUnlimitedScans(entitlement.proUntil)) {
    return { allowed: true, via: "pro" };
  }

  const rec = getSessionRecord(sid);
  if (entitlement && entitlement.credits > rec.credits) {
    rec.credits = entitlement.credits;
  }

  if (rec.credits > 0) {
    rec.credits -= 1;
    return { allowed: true, via: "credit" };
  }

  if (rec.freshScans < FREE_DAILY_SCANS) {
    rec.freshScans += 1;
    return { allowed: true, via: "free" };
  }

  return { allowed: false, reason: "quota_exceeded" };
}

export interface QuotaSnapshot {
  tier: "free" | "pro";
  freshScansRemaining: number;
  dailyLimit: number;
  credits: number;
  proUntil: number | null;
  source: "anonymous" | "entitlement";
}

export function quotaSnapshot(
  sid: string,
  entitlement: EntitlementPayload | null,
): QuotaSnapshot {
  const rec = getSessionRecord(sid);
  const pro = entitlement ? hasUnlimitedScans(entitlement.proUntil) : false;
  if (entitlement && entitlement.credits > rec.credits) {
    rec.credits = entitlement.credits;
  }
  return {
    tier: pro ? "pro" : "free",
    freshScansRemaining: pro ? Number.POSITIVE_INFINITY : Math.max(0, FREE_DAILY_SCANS - rec.freshScans),
    dailyLimit: FREE_DAILY_SCANS,
    credits: rec.credits,
    proUntil: entitlement?.proUntil ?? null,
    source: entitlement ? "entitlement" : "anonymous",
  };
}

export function serializeQuota(q: QuotaSnapshot): {
  tier: "free" | "pro";
  freshScansRemaining: number;
  dailyLimit: number;
  credits: number;
  proUntil: number | null;
  source: "anonymous" | "entitlement";
} {
  return {
    ...q,
    freshScansRemaining: Number.isFinite(q.freshScansRemaining) ? q.freshScansRemaining : -1,
  };
}

export function proDurationForPlan(plan: PlanId): number | null {
  if (plan === "pro_monthly") return PRO_MONTHLY_MS;
  if (plan === "pro_annual") return PRO_ANNUAL_MS;
  return null;
}

export function creditsForPlan(plan: PlanId): number {
  return plan === "scan_pack_100" ? SCAN_PACK_CREDITS : 0;
}

export function recordFulfillment(sessionId: string, data: WebhookFulfillment): void {
  webhookFulfillments.set(sessionId, data);
  if (webhookFulfillments.size > 10_000) {
    const cutoff = Date.now() - 30 * DAY_MS;
    for (const [k, v] of webhookFulfillments) {
      if (v.fulfilledAt < cutoff) webhookFulfillments.delete(k);
    }
  }
}

export function takeFulfillment(sessionId: string): WebhookFulfillment | null {
  return webhookFulfillments.get(sessionId) ?? null;
}

export function buildEntitlement(
  sid: string,
  plan: PlanId,
  email: string | null,
): EntitlementPayload {
  const duration = proDurationForPlan(plan);
  const existing = sessions.get(sid);
  return {
    sid,
    plan,
    proUntil: duration ? Date.now() + duration : null,
    credits: creditsForPlan(plan) + (existing?.credits ?? 0),
    email,
    issuedAt: Date.now(),
  };
}

export function signEntitlement(payload: EntitlementPayload): string {
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = crypto
    .createHmac("sha256", entitlementSecret())
    .update(body)
    .digest("base64url");
  return `${body}.${sig}`;
}

export function verifyEntitlement(token: string | undefined | null): EntitlementPayload | null {
  if (!token || typeof token !== "string" || !token.includes(".")) return null;
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  const expected = crypto
    .createHmac("sha256", entitlementSecret())
    .update(body)
    .digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as EntitlementPayload;
    if (typeof parsed.sid !== "string" || typeof parsed.issuedAt !== "number") return null;
    if (!["pro_monthly", "pro_annual", "scan_pack_100"].includes(parsed.plan)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function cacheKey(chain: string, address: string): string {
  return `${chain}:${address.toLowerCase()}`;
}

export function getCachedScan<T>(key: string): T | null {
  const hit = scanCache.get(key);
  if (!hit) return null;
  if (hit.expiresAt < Date.now()) {
    scanCache.delete(key);
    return null;
  }
  return hit.response as T;
}

export function setCachedScan(key: string, response: unknown): void {
  scanCache.set(key, { response, expiresAt: Date.now() + SCAN_CACHE_TTL_MS });
  if (scanCache.size > 5_000) {
    const now = Date.now();
    for (const [k, v] of scanCache) {
      if (v.expiresAt < now) scanCache.delete(k);
    }
  }
}

export function newSessionId(): string {
  return crypto.randomUUID();
}

export function storeSessionCredits(sid: string, credits: number): void {
  const rec = getSessionRecord(sid);
  rec.credits += credits;
}

export function storeSessionPro(sid: string, proUntil: number): void {
  const rec = getSessionRecord(sid);
  rec.proUntil = proUntil;
}

if (typeof setInterval !== "undefined") {
  const timer = setInterval(pruneSessions, 60 * 60 * 1000);
  if (typeof timer === "object" && timer && "unref" in timer) timer.unref();
}
