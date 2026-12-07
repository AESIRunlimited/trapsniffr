import { NextRequest, NextResponse } from "next/server";
import Stripe from "stripe";
import {
  buildEntitlement,
  recordFulfillment,
  signEntitlement,
  storeSessionCredits,
  storeSessionPro,
} from "@/lib/entitlements";
import type { PlanId } from "@/lib/types";

export const runtime = "nodejs";

export async function POST(req: NextRequest): Promise<NextResponse> {
  const secret = process.env.STRIPE_SECRET_KEY;
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;

  if (!secret || !webhookSecret) {
    return NextResponse.json(
      { ok: false, error: "Stripe webhook is not configured (missing STRIPE_SECRET_KEY or STRIPE_WEBHOOK_SECRET)." },
      { status: 503 },
    );
  }

  const signature = req.headers.get("stripe-signature");
  if (!signature) {
    return NextResponse.json({ ok: false, error: "Missing stripe-signature header." }, { status: 400 });
  }

  const rawBody = await req.text();
  let event: Stripe.Event;
  try {
    const stripe = new Stripe(secret);
    event = stripe.webhooks.constructEvent(rawBody, signature, webhookSecret);
  } catch (err) {
    const message = err instanceof Error ? err.message : "signature verification failed";
    return NextResponse.json(
      { ok: false, error: `Webhook signature verification failed: ${message}` },
      { status: 400 },
    );
  }

  if (event.type === "checkout.session.completed") {
    const session = event.data.object as Stripe.Checkout.Session;
    const plan = (session.metadata?.plan ?? "") as PlanId;
    const tsSessionId = session.metadata?.tsSessionId || session.client_reference_id || "";

    if (!["pro_monthly", "pro_annual", "scan_pack_100"].includes(plan)) {
      return NextResponse.json({ received: true, note: "unrecognized plan metadata" });
    }

    const email =
      session.customer_details?.email ??
      (typeof session.customer_email === "string" ? session.customer_email : null);

    recordFulfillment(session.id, {
      plan,
      email,
      customerId: typeof session.customer === "string" ? session.customer : null,
      amountTotal: session.amount_total,
      currency: session.currency,
      fulfilledAt: Date.now(),
    });

    if (tsSessionId && /^[0-9a-fA-F-]{8,64}$/.test(tsSessionId)) {
      const entitlement = buildEntitlement(tsSessionId, plan, email);
      if (entitlement.proUntil) storeSessionPro(tsSessionId, entitlement.proUntil);
      if (entitlement.credits > 0) storeSessionCredits(tsSessionId, entitlement.credits);
    }
  }

  if (event.type === "customer.subscription.deleted") {
    // Pro access is enforced by the signed token expiry (proUntil); a signed
    // token cannot be shortened retroactively without the secret, and monthly
    // periods are bounded to 35 days — the exposure window is the paid term.
    return NextResponse.json({ received: true });
  }

  return NextResponse.json({ received: true });
}
