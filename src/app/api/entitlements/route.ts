import { NextRequest, NextResponse } from "next/server";
import Stripe from "stripe";
import {
  buildEntitlement,
  newSessionId,
  signEntitlement,
  storeSessionCredits,
  storeSessionPro,
  takeFulfillment,
} from "@/lib/entitlements";
import type { PlanId } from "@/lib/types";

export const runtime = "nodejs";

/**
 * Exchanges a Stripe Checkout session_id (from the success_url redirect) for
 * a signed entitlement token. The webhook records fulfillment server-side;
 * this route verifies the session directly with Stripe, so a forged
 * session_id cannot mint entitlements.
 */
export async function GET(req: NextRequest): Promise<NextResponse> {
  const secret = process.env.STRIPE_SECRET_KEY;
  if (!secret) {
    return NextResponse.json(
      { ok: false, configured: false, error: "Stripe billing is not configured on this deployment." },
      { status: 503 },
    );
  }

  const sessionId = req.nextUrl.searchParams.get("session_id") ?? "";
  if (!/^cs_(test|live)_[A-Za-z0-9]+$/.test(sessionId)) {
    return NextResponse.json(
      { ok: false, configured: true, error: "A valid Stripe checkout session_id is required." },
      { status: 400 },
    );
  }

  const fulfillment = takeFulfillment(sessionId);
  let sid = req.cookies.get("ts_sid")?.value ?? "";
  if (!/^[0-9a-fA-F-]{8,64}$/.test(sid)) {
    sid = fulfillment ? newSessionId() : sid;
  }

  try {
    const stripe = new Stripe(secret);
    const session = await stripe.checkout.sessions.retrieve(sessionId);

    if (session.payment_status !== "paid" && session.status !== "complete") {
      return NextResponse.json(
        { ok: false, configured: true, error: "Checkout session is not paid yet." },
        { status: 402 },
      );
    }

    const plan = (session.metadata?.plan ?? fulfillment?.plan ?? "") as PlanId;
    if (!["pro_monthly", "pro_annual", "scan_pack_100"].includes(plan)) {
      return NextResponse.json(
        { ok: false, configured: true, error: "Checkout session has no recognizable TrapSniffr plan." },
        { status: 400 },
      );
    }

    const clientSessionId = session.metadata?.tsSessionId || session.client_reference_id || "";
    if (/^[0-9a-fA-F-]{8,64}$/.test(clientSessionId)) sid = clientSessionId;
    if (!/^[0-9a-fA-F-]{8,64}$/.test(sid)) sid = newSessionId();

    const email =
      session.customer_details?.email ??
      (typeof session.customer_email === "string" ? session.customer_email : fulfillment?.email ?? null);

    const entitlement = buildEntitlement(sid, plan, email);
    if (entitlement.proUntil) storeSessionPro(sid, entitlement.proUntil);
    if (entitlement.credits > 0) storeSessionCredits(sid, entitlement.credits);

    const token = signEntitlement(entitlement);
    const res = NextResponse.json({
      ok: true,
      configured: true,
      plan,
      token,
      entitlement,
    });
    res.cookies.set("ts_ent", token, {
      httpOnly: false,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 60 * 60 * 24 * 400,
    });
    res.cookies.set("ts_sid", sid, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 60 * 60 * 24 * 365,
    });
    return res;
  } catch (err) {
    const message = err instanceof Error ? err.message : "Stripe session lookup failed.";
    return NextResponse.json(
      { ok: false, configured: true, error: `Could not verify checkout session: ${message}` },
      { status: 502 },
    );
  }
}
