import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { chainByIdSchema, getChain, validateAddress } from "@/lib/chains";
import { runForensicPipeline, generateSummary } from "@/lib/agents";
import {
  cacheKey,
  consumeScan,
  getCachedScan,
  newSessionId,
  quotaSnapshot,
  serializeQuota,
  setCachedScan,
  verifyEntitlement,
} from "@/lib/entitlements";
import type { AuditErrorResponse, AuditResponse } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const auditRequestSchema = z.object({
  address: z.string().min(8).max(120),
  chain: z
    .union([chainByIdSchema, z.literal("auto")])
    .optional()
    .default("auto"),
});

function sessionFrom(req: NextRequest): string {
  const header = req.headers.get("x-ts-session");
  if (header && /^[0-9a-fA-F-]{8,64}$/.test(header)) return header;
  const cookie = req.cookies.get("ts_sid")?.value;
  if (cookie && /^[0-9a-fA-F-]{8,64}$/.test(cookie)) return cookie;
  return newSessionId();
}

function entitlementFrom(req: NextRequest) {
  const header = req.headers.get("x-ts-ent");
  const cookie = req.cookies.get("ts_ent")?.value;
  return verifyEntitlement(header ?? cookie);
}

function errorResponse(
  body: AuditErrorResponse,
  status: number,
  sessionId: string,
): NextResponse {
  const res = NextResponse.json(body, { status });
  res.cookies.set("ts_sid", sessionId, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
  });
  return res;
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  let sessionId = sessionFrom(req);
  let entitlement = entitlementFrom(req);

  if (entitlement && entitlement.sid !== sessionId) {
    sessionId = entitlement.sid;
  }

  let bodyJson: unknown;
  try {
    bodyJson = await req.json();
  } catch {
    return errorResponse(
      { ok: false, error: "Request body must be valid JSON.", code: "invalid_input" },
      400,
      sessionId,
    );
  }

  const parsed = auditRequestSchema.safeParse(bodyJson);
  if (!parsed.success) {
    return errorResponse(
      {
        ok: false,
        error: `Invalid request: ${parsed.error.issues.map((i) => `${i.path.join(".") || "body"} — ${i.message}`).join("; ")}`,
        code: "invalid_input",
      },
      400,
      sessionId,
    );
  }

  const validation = validateAddress(parsed.data.address, parsed.data.chain);
  if (!validation.ok || !validation.chain) {
    return errorResponse(
      { ok: false, error: validation.error ?? "Invalid token address.", code: "invalid_input" },
      400,
      sessionId,
    );
  }

  const chain = validation.chain;
  const key = cacheKey(chain.id, validation.normalized);

  const cached = await getCachedScan<AuditResponse>(key);
  const quota = await quotaSnapshot(sessionId, entitlement);

  if (cached) {
    const res = NextResponse.json({ ...cached, cached: true, quota: serializeQuota(quota) });
    res.cookies.set("ts_sid", sessionId, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 60 * 60 * 24 * 365,
    });
    return res;
  }

  const consumption = await consumeScan(sessionId, entitlement);
  if (!consumption.allowed) {
    return errorResponse(
      {
        ok: false,
        code: "quota_exceeded",
        error:
          "Daily free scan limit reached (10 fresh scans per UTC day). View a recent cached scan, buy a Scan Boost Pack, or upgrade to TrapSniffr Pro for unlimited scans.",
        quota: serializeQuota(await quotaSnapshot(sessionId, entitlement)),
      },
      429,
      sessionId,
    );
  }

  try {
    const { signals, stages } = await runForensicPipeline(chain, validation.normalized);
    const stagesWithSummary = [
      ...stages,
      {
        id: "summary" as const,
        label: "Plain-English Verdict",
        status: "done" as const,
        sources: [process.env.OPENROUTER_API_KEY ? "OpenRouter free models" : "Deterministic engine"],
        note: "Grounded summary generated from the computed RiskAssessment.",
      },
    ];

    const { computeTokenRiskScore } = await import("@/lib/scoring");
    const assessment = computeTokenRiskScore(signals);
    const summary = await generateSummary(signals, assessment, chain.label);

    const payload: AuditResponse = {
      ok: true,
      cached: false,
      request: {
        address: validation.normalized,
        chain: chain.id,
        chainLabel: chain.label,
        detectedChains: validation.detected
          ? [validation.detected.primary.id, ...validation.detected.alternates.map((c) => c.id)]
          : [chain.id],
      },
      signals,
      assessment,
      summary,
      stages: stagesWithSummary,
      quota: serializeQuota(await quotaSnapshot(sessionId, entitlement)),
      generatedAt: Date.now(),
    };

    setCachedScan(key, payload);

    const res = NextResponse.json(payload);
    res.cookies.set("ts_sid", sessionId, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 60 * 60 * 24 * 365,
    });
    return res;
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Unexpected error during forensic pipeline.";
    return errorResponse(
      {
        ok: false,
        error: `Forensic pipeline failed: ${message}. Try again — no scans were consumed beyond this attempt.`,
        code: "server_error",
      },
      500,
      sessionId,
    );
  }
}
