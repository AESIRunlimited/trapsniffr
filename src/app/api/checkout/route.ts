import { NextRequest, NextResponse } from "next/server";
import Stripe from "stripe";
import { z } from "zod";
import type { CheckoutResponse, PlanId } from "@/lib/types";

export const runtime = "nodejs";

const checkoutSchema = z.object({
  plan: z.enum(["pro_monthly", "pro_annual", "scan_pack_100"]),
  sessionId: z.string().min(8).max(64).optional(),
});

function priceIdFor(plan: PlanId): string | undefined {
  switch (plan) {
    case "pro_monthly":
      return process.env.STRIPE_PRICE_PRO_MONTHLY;
    case "pro_annual":
      return process.env.STRIPE_PRICE_PRO_ANNUAL;
    case "scan_pack_100":
      return process.env.STRIPE_PRICE_SCAN_PACK_100;
  }
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  const secret = process.env.STRIPE_SECRET_KEY;
  if (!secret) {
    const body: CheckoutResponse = {
      ok: false,
      configured: false,
      error:
        "Stripe billing is not configured on this deployment. Add STRIPE_SECRET_KEY and price IDs to enable checkout.",
    };
    return NextResponse.json(body, { status: 503 });
  }

  let bodyJson: unknown;
  try {
    bodyJson = await req.json();
  } catch {
    return NextResponse.json(
      { ok: false, configured: true, error: "Request body must be valid JSON." } satisfies CheckoutResponse,
      { status: 400 },
    );
  }

  const parsed = checkoutSchema.safeParse(bodyJson);
  if (!parsed.success) {
    return NextResponse.json(
      {
        ok: false,
        configured: true,
        error: "Invalid plan. Choose pro_monthly, pro_annual, or scan_pack_100.",
      } satisfies CheckoutResponse,
      { status: 400 },
    );
  }

  const priceId = priceIdFor(parsed.data.plan);
  if (!priceId) {
    return NextResponse.json(
      {
        ok: false,
        configured: true,
        error: `No Stripe price ID configured for ${parsed.data.plan}. Set the matching STRIPE_PRICE_* environment variable.`,
      } satisfies CheckoutResponse,
      { status: 503 },
    );
  }

  const origin =
    process.env.NEXT_PUBLIC_SITE_URL || req.headers.get("origin") || new URL(req.url).origin;
  const clientSessionId = parsed.data.sessionId ?? "";

  try {
    const stripe = new Stripe(secret);
    const isSubscription = parsed.data.plan !== "scan_pack_100";
    const session = await stripe.checkout.sessions.create({
      mode: isSubscription ? "subscription" : "payment",
      line_items: [{ price: priceId, quantity: 1 }],
      success_url: `${origin}/?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${origin}/?checkout=cancelled`,
      client_reference_id: clientSessionId || undefined,
      metadata: { plan: parsed.data.plan, tsSessionId: clientSessionId },
      allow_promotion_codes: true,
    });

    if (!session.url) {
      return NextResponse.json(
        { ok: false, configured: true, error: "Stripe did not return a checkout URL." } satisfies CheckoutResponse,
        { status: 502 },
      );
    }

    return NextResponse.json({ ok: true, configured: true, url: session.url } satisfies CheckoutResponse);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Stripe checkout failed.";
    return NextResponse.json(
      { ok: false, configured: true, error: `Stripe checkout error: ${message}` } satisfies CheckoutResponse,
      { status: 502 },
    );
  }
}
