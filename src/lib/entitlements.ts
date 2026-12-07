import crypto from "node:crypto";
import type { EntitlementPayload, PlanId } from "./types";

export const FREE_DAILY_SCANS = 10;
export const SCAN_PACK_CREDITS = 100;
export const SCAN_CACHE_TTL_MS = 90_000;

const SESSION_TTL_SECONDS = 60 * 60 * 24 * 400;
const FULFILLMENT_TTL_SECONDS = 60 * 60 * 24 * 30;

const REDIS_URL = process.env.UPSTASH_REDIS_REST_URL;
const REDIS_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN;
export const redisEnabled = Boolean(REDIS_URL && REDIS_TOKEN);

const KEY_PREFIX = "tsn:";

interface SessionRecord {
  utcDay: string;
  freshScans: number;
  credits: number;
  proUntil: number;
}

function emptyRecord(today: string): SessionRecord {
  return { utcDay: today, freshScans: 0, credits: 0, proUntil: 0 };
}

function decodeRecord(raw: string | null | undefined, today: string): SessionRecord {
  if (!raw) return emptyRecord(today);
  try {
    const parsed = JSON.parse(raw) as Partial<SessionRecord>;
    const rec: SessionRecord = {
      utcDay: typeof parsed.utcDay === "string" ? parsed.utcDay : today,
      freshScans: Number.isFinite(parsed.freshScans) ? Number(parsed.freshScans) : 0,
      credits: Number.isFinite(parsed.credits) ? Number(parsed.credits) : 0,
      proUntil: Number.isFinite(parsed.proUntil) ? Number(parsed.proUntil) : 0,
    };
    if (rec.utcDay !== today) {
      rec.utcDay = today;
      rec.freshScans = 0;
    }
    return rec;
  } catch {
    return emptyRecord(today);
  }
}

function utcDay(date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

// ─── Upstash Redis (REST) ─────────────────────────────────────────────────

async function redis<T = unknown>(...args: (string | number)[]): Promise<T | null> {
  if (!redisEnabled) return null;
  const res = await fetch(REDIS_URL as string, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${REDIS_TOKEN}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(args),
    signal: AbortSignal.timeout(5_000),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`upstash ${res.status}`);
  const json = (await res.json()) as { result?: T | null; error?: string };
  if (json.error) throw new Error(`upstash: ${json.error}`);
  return json.result ?? null;
}

const CONSUME_LUA = `
local rec = {utcDay=ARGV[1], freshScans=0, credits=0, proUntil=0}
local data = redis.call('GET', KEYS[1])
if data then rec = cjson.decode(data) end
if rec.utcDay ~= ARGV[1] then rec.utcDay = ARGV[1]; rec.freshScans = 0 end
local entProUntil = tonumber(ARGV[2])
local entCredits = tonumber(ARGV[3])
local nowMs = tonumber(ARGV[4])
local ttl = tonumber(ARGV[5])
local dailyLimit = tonumber(ARGV[6])
if entProUntil and entProUntil > 0 and entProUntil > nowMs then
  redis.call('SET', KEYS[1], cjson.encode(rec), 'EX', ttl)
  return {'pro', cjson.encode(rec)}
end
if entCredits and entCredits > tonumber(rec.credits) then rec.credits = entCredits end
if tonumber(rec.credits) > 0 then
  rec.credits = tonumber(rec.credits) - 1
  redis.call('SET', KEYS[1], cjson.encode(rec), 'EX', ttl)
  return {'credit', cjson.encode(rec)}
end
if tonumber(rec.freshScans) < dailyLimit then
  rec.freshScans = tonumber(rec.freshScans) + 1
  redis.call('SET', KEYS[1], cjson.encode(rec), 'EX', ttl)
  return {'free', cjson.encode(rec)}
end
redis.call('SET', KEYS[1], cjson.encode(rec), 'EX', ttl)
return {'exceeded', cjson.encode(rec)}
`;

const GRANT_LUA = `
local rec = {utcDay=ARGV[1], freshScans=0, credits=0, proUntil=0}
local data = redis.call('GET', KEYS[1])
if data then rec = cjson.decode(data) end
if rec.utcDay ~= ARGV[1] then rec.utcDay = ARGV[1]; rec.freshScans = 0 end
local nowMs = tonumber(ARGV[2])
local proMs = tonumber(ARGV[3])
local packCredits = tonumber(ARGV[4])
if proMs > 0 then
  local base = math.max(nowMs, tonumber(rec.proUntil) or 0)
  rec.proUntil = base + proMs
else
  rec.credits = tonumber(rec.credits) + packCredits
end
redis.call('SET', KEYS[1], cjson.encode(rec), 'EX', tonumber(ARGV[5]))
return cjson.encode(rec)
`;

// ─── In-memory fallback (local dev / Redis outage) ────────────────────────

const sessions = new Map<string, SessionRecord>();
const memoryFulfillments = new Map<string, WebhookFulfillment>();
const memoryCache = new Map<string, { response: unknown; expiresAt: number }>();

function memorySession(sid: string): SessionRecord {
  let rec = sessions.get(sid);
  const today = utcDay();
  if (!rec) {
    rec = emptyRecord(today);
    sessions.set(sid, rec);
  }
  if (rec.utcDay !== today) {
    rec.utcDay = today;
    rec.freshScans = 0;
  }
  return rec;
}

if (typeof setInterval !== "undefined") {
  const timer = setInterval(() => {
    const now = Date.now();
    for (const [k, v] of memoryCache) if (v.expiresAt < now) memoryCache.delete(k);
    if (sessions.size > 50_000) {
      for (const [sid, rec] of sessions) {
        if (rec.proUntil < now && rec.credits <= 0) sessions.delete(sid);
      }
    }
  }, 60 * 60 * 1000);
  if (typeof timer === "object" && timer && "unref" in timer) timer.unref();
}

// ─── Entitlement token signing ────────────────────────────────────────────

let bootSecret: string | null = null;

function bootFallbackSecret(): string {
  if (!bootSecret) bootSecret = crypto.randomBytes(32).toString("hex");
  return bootSecret;
}

export function entitlementSecret(): string {
  return (
    process.env.ENTITLEMENT_SECRET ||
    process.env.STRIPE_SECRET_KEY ||
    bootFallbackSecret()
  );
}

export function newSessionId(): string {
  return crypto.randomUUID();
}

// ─── Quota & scan consumption ─────────────────────────────────────────────

export function hasUnlimitedScans(proUntil: number | null | undefined): boolean {
  return proUntil != null && proUntil > Date.now();
}

export type ConsumeResult =
  | { allowed: true; via: "pro" | "credit" | "free" }
  | { allowed: false; reason: "quota_exceeded" };

export async function consumeScan(
  sid: string,
  entitlement: EntitlementPayload | null,
): Promise<ConsumeResult> {
  const today = utcDay();
  const now = Date.now();
  const entProUntil =
    entitlement?.proUntil != null && hasUnlimitedScans(entitlement.proUntil)
      ? Math.floor(entitlement.proUntil)
      : 0;
  const entCredits = entitlement?.credits ?? 0;

  if (redisEnabled) {
    try {
      const result = await redis<[string, string]>(
        "EVAL",
        CONSUME_LUA,
        "1",
        `${KEY_PREFIX}sess:${sid}`,
        today,
        entProUntil,
        entCredits,
        now,
        SESSION_TTL_SECONDS,
        FREE_DAILY_SCANS,
      );
      if (result) {
        const mode = result[0];
        if (mode === "pro") return { allowed: true, via: "pro" };
        if (mode === "credit") return { allowed: true, via: "credit" };
        if (mode === "free") return { allowed: true, via: "free" };
        return { allowed: false, reason: "quota_exceeded" };
      }
    } catch {
      // fall through to in-memory
    }
  }

  const rec = memorySession(sid);
  if (entProUntil > 0) return { allowed: true, via: "pro" };
  if (entCredits > rec.credits) rec.credits = entCredits;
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

export async function quotaSnapshot(
  sid: string,
  entitlement: EntitlementPayload | null,
): Promise<QuotaSnapshot> {
  const today = utcDay();
  let rec: SessionRecord | null = null;

  if (redisEnabled) {
    try {
      const raw = await redis<string | null>("GET", `${KEY_PREFIX}sess:${sid}`);
      rec = decodeRecord(typeof raw === "string" ? raw : null, today);
    } catch {
      rec = null;
    }
  }
  if (!rec) rec = memorySession(sid);

  const proActive =
    entitlement && hasUnlimitedScans(entitlement.proUntil)
      ? true
      : rec.proUntil > Date.now();
  if (entitlement && entitlement.credits > rec.credits) rec.credits = entitlement.credits;

  return {
    tier: proActive ? "pro" : "free",
    freshScansRemaining: proActive
      ? Number.POSITIVE_INFINITY
      : Math.max(0, FREE_DAILY_SCANS - rec.freshScans),
    dailyLimit: FREE_DAILY_SCANS,
    credits: rec.credits,
    proUntil: rec.proUntil > 0 ? rec.proUntil : null,
    source: entitlement ? "entitlement" : "anonymous",
  };
}

// ─── Plan granting (webhook + checkout success) ──────────────────────────

const DAY_MS = 24 * 60 * 60 * 1000;
const PRO_MONTHLY_MS = 35 * DAY_MS;
const PRO_ANNUAL_MS = 370 * DAY_MS;

export function proDurationForPlan(plan: PlanId): number {
  if (plan === "pro_monthly") return PRO_MONTHLY_MS;
  if (plan === "pro_annual") return PRO_ANNUAL_MS;
  return 0;
}

export function creditsForPlan(plan: PlanId): number {
  return plan === "scan_pack_100" ? SCAN_PACK_CREDITS : 0;
}

export async function grantPlan(
  sid: string,
  plan: PlanId,
  email: string | null,
): Promise<EntitlementPayload> {
  const today = utcDay();
  const now = Date.now();
  const proMs = proDurationForPlan(plan);
  const packCredits = creditsForPlan(plan);

  if (redisEnabled) {
    try {
      const raw = await redis<string>(
        "EVAL",
        GRANT_LUA,
        "1",
        `${KEY_PREFIX}sess:${sid}`,
        today,
        now,
        proMs,
        packCredits,
        SESSION_TTL_SECONDS,
      );
      if (typeof raw === "string") {
        const rec = decodeRecord(raw, today);
        return {
          sid,
          plan,
          proUntil: rec.proUntil > 0 ? rec.proUntil : null,
          credits: rec.credits,
          email,
          issuedAt: now,
        };
      }
    } catch {
      // fall through to in-memory
    }
  }

  const rec = memorySession(sid);
  if (proMs > 0) {
    rec.proUntil = Math.max(now, rec.proUntil) + proMs;
  } else {
    rec.credits += packCredits;
  }
  return {
    sid,
    plan,
    proUntil: rec.proUntil > 0 ? rec.proUntil : null,
    credits: rec.credits,
    email,
    issuedAt: now,
  };
}

// ─── Webhook fulfillment records ──────────────────────────────────────────

export interface WebhookFulfillment {
  plan: PlanId;
  email: string | null;
  customerId: string | null;
  amountTotal: number | null;
  currency: string | null;
  fulfilledAt: number;
}

export async function recordFulfillment(
  sessionId: string,
  data: WebhookFulfillment,
): Promise<void> {
  memoryFulfillments.set(sessionId, data);
  if (redisEnabled) {
    try {
      await redis(
        "SET",
        `${KEY_PREFIX}fulfill:${sessionId}`,
        JSON.stringify(data),
        "EX",
        FULFILLMENT_TTL_SECONDS,
      );
    } catch {
      // memory copy already stored
    }
  }
}

export async function takeFulfillment(
  sessionId: string,
): Promise<WebhookFulfillment | null> {
  if (redisEnabled) {
    try {
      const raw = await redis<string | null>("GET", `${KEY_PREFIX}fulfill:${sessionId}`);
      if (typeof raw === "string") {
        return JSON.parse(raw) as WebhookFulfillment;
      }
    } catch {
      // fall through to memory
    }
  }
  return memoryFulfillments.get(sessionId) ?? null;
}

// ─── Scan response cache (90s TTL) ────────────────────────────────────────

export function cacheKey(chain: string, address: string): string {
  return `${chain}:${address.toLowerCase()}`;
}

export async function getCachedScan<T>(key: string): Promise<T | null> {
  if (redisEnabled) {
    try {
      const raw = await redis<string | null>("GET", `${KEY_PREFIX}cache:${key}`);
      if (typeof raw === "string") return JSON.parse(raw) as T;
      return null;
    } catch {
      // fall through to memory
    }
  }
  const hit = memoryCache.get(key);
  if (!hit) return null;
  if (hit.expiresAt < Date.now()) {
    memoryCache.delete(key);
    return null;
  }
  return hit.response as T;
}

export async function setCachedScan(key: string, response: unknown): Promise<void> {
  memoryCache.set(key, { response, expiresAt: Date.now() + SCAN_CACHE_TTL_MS });
  if (memoryCache.size > 5_000) {
    const now = Date.now();
    for (const [k, v] of memoryCache) if (v.expiresAt < now) memoryCache.delete(k);
  }
  if (redisEnabled) {
    try {
      await redis(
        "SET",
        `${KEY_PREFIX}cache:${key}`,
        JSON.stringify(response),
        "EX",
        Math.ceil(SCAN_CACHE_TTL_MS / 1000),
      );
    } catch {
      // memory copy already stored
    }
  }
}

// ─── Signed entitlement tokens ────────────────────────────────────────────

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
    const parsed = JSON.parse(
      Buffer.from(body, "base64url").toString("utf8"),
    ) as EntitlementPayload;
    if (typeof parsed.sid !== "string" || typeof parsed.issuedAt !== "number") return null;
    if (!["pro_monthly", "pro_annual", "scan_pack_100"].includes(parsed.plan)) return null;
    return parsed;
  } catch {
    return null;
  }
}
