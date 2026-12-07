# TrapSniffr 🐕

**Multi-chain Web3 token forensics.** TrapSniffr runs parallel honeypot simulations, liquidity-lock audits, and authority checks across 10+ chains, computes a **deterministic 0–100 Risk Score** with Hard Veto overrides, and renders a void-black neon dashboard with a grounded plain-English AI briefing.

> Sniff out hidden honeypots and rug vectors in real time.

## Feature Overview

- **10+ chain families** — Ethereum, Base, BNB Chain, Arbitrum, Polygon, Optimism, Avalanche (EVM), Solana, Bitcoin (Runes/BRC-20), Sui, Aptos, TON, Tron, XRPL, Stellar, Cardano — with format-based auto-detection (`0x40hex` → EVM, base58 32–44 → Solana, etc.) and manual pinning for ambiguous formats.
- **Deterministic scoring engine** (`src/lib/scoring.ts`) — pure TypeScript, zero LLM influence:
  - Honeypot sub-score (weight 0.40): sell revert (+ veto `CONFIRMED_SELL_REVERT`), effective sell tax (≥90% → veto `EXTREME_SELL_TAX_90_PLUS`), mutable tax cap, freeze/deny/blacklist hooks.
  - Rug Pull sub-score (weight 0.40): LP burn/lock age, trusted locker, mint authority + mutable supply (unlocked LP + active mint → veto `UNLOCKED_LP_WITH_ACTIVE_MINT`), unprotected admin/upgrade, holder concentration.
  - Behavioral/Market sub-score (weight 0.20): deployer rug history, recent sellers, liquidity depth vs FDV.
  - Coverage penalty `min(10, missingChecks × 2)`, Hard Veto floors (95 / 90 / 75), tier bands (LOW 0–24, MODERATE 25–49, HIGH 50–74, CRITICAL 75–100), confidence (HIGH/MEDIUM/LOW).
- **Live data pipelines** (server-side, strict Zod validation, `AbortSignal.timeout` guards):
  - [GoPlus Security API v1](https://docs.gopluslabs.com) (`api.gopluslabs.io`) — EVM/Solana/Sui token security.
  - [RugCheck](https://api.rugcheck.xyz) — Solana mint authority & LP risk summary.
  - [DexScreener](https://docs.dexscreener.com) — live liquidity USD, FDV/market cap, pool age.
- **Grounded AI briefings via OpenRouter free models** — `openrouter/free` primary with `:free` fallbacks; the model only receives verified `AuditSignals` + the computed `RiskAssessment` and is instructed never to alter scores or invent flags. A deterministic template summary is used when OpenRouter is absent, rate-limited, or returns malformed output.
- **Zero mock data** — when a chain has no reachable data source, checks are marked missing, the coverage penalty applies, and confidence drops; nothing is fabricated.
- **Monetization** — Free Sniff (10 fresh scans per UTC day + free cached views within a 90s TTL), TrapSniffr Pro (unlimited scans, raw JSON export), Scan Boost Pack (+100 credits). Stripe Checkout + signature-verified webhook + HMAC-signed entitlement tokens. Everything gates off cleanly when Stripe env keys are absent.
- **Security hardening** — per-chain regex validation blocks malformed/SSRF-ish input, `nosniff`, `strict-origin-when-cross-origin`, `X-Frame-Options: DENY` and a CSP via `next.config.ts`, timing-safe HMAC verification, Stripe webhook signature verification, API keys strictly server-side.

## Getting Started

```bash
npm install
cp .env.example .env.local   # optional keys — the app runs without any of them
npm run dev
```

Open http://localhost:3000, paste a token address, hit **SNIFF TOKEN**.

### Environment

| Variable | Required | Purpose |
| --- | --- | --- |
| `OPENROUTER_API_KEY` | no | Enables OpenRouter free-model briefings; without it the deterministic summary engine is used |
| `STRIPE_SECRET_KEY` | no | Enables checkout; without it the paywall renders in "not configured" mode |
| `STRIPE_WEBHOOK_SECRET` | for webhook | Signature verification on `/api/webhooks/stripe` |
| `STRIPE_PRICE_PRO_MONTHLY` / `STRIPE_PRICE_PRO_ANNUAL` / `STRIPE_PRICE_SCAN_PACK_100` | for checkout | Stripe price IDs |
| `ENTITLEMENT_SECRET` | recommended | HMAC key for signed entitlement tokens (falls back to `STRIPE_SECRET_KEY`, then an ephemeral boot secret) |
| `NEXT_PUBLIC_SITE_URL` | no | Success/cancel URL base for Stripe checkout |
| `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` | recommended for Vercel | Backs quota, scan cache and webhook fulfillment with Redis; without them the app uses per-instance in-memory state |

## Architecture

```
src/
├── app/
│   ├── api/audit/route.ts            # POST — validate → cache/quota → forensic pipeline → score → briefing
│   ├── api/checkout/route.ts         # POST — Stripe Checkout session (gates off if unconfigured)
│   ├── api/webhooks/stripe/route.ts  # POST — signature-verified fulfillment
│   ├── api/entitlements/route.ts     # GET  — exchange checkout session_id for signed entitlement
│   ├── layout.tsx / page.tsx / globals.css
├── components/
│   ├── AuditDashboard.tsx   # gauge, veto banners, briefing, sub-scores, 4 forensic tabs
│   ├── RiskGauge.tsx        # radial 0–100 SVG gauge with tier accents
│   ├── OnboardingModal.tsx  # skippable 4-step walkthrough (replayable via "How It Works")
│   └── PaywallModal.tsx     # Free / Pro / Scan Boost Pack plans
└── lib/
    ├── chains.ts        # chain registry, regexes, auto-detection, strict validation
    ├── scoring.ts       # pure deterministic scoring engine (unit-testable)
    ├── agents.ts        # GoPlus / RugCheck / DexScreener clients + OpenRouter SummaryAgent
    ├── entitlements.ts  # quota store, scan cache (90s TTL), signed entitlement tokens
    └── types.ts         # shared contracts
```

### Scoring invariants (verified by test)

| Scenario | Result |
| --- | --- |
| Confirmed sell revert | veto, score floored at 95 |
| Sell tax ≥ 90% | veto, score floored at 95 |
| Unlocked LP + active mint authority | veto, score floored at 90 |
| Unverified EVM source | veto, score floored at 75 |
| 3 missing checks | +6 coverage penalty, LOW confidence |
| Clean token, full coverage | 0, LOW, HIGH confidence |
| Worst behavioral case | behavioral sub-score 100 |

## Deployment Notes

### Vercel (recommended)

1. Import the repo, framework preset **Next.js** — no build config needed.
2. Set all environment variables from the table above in **Project → Settings → Environment Variables**.
3. Create a free **Upstash Redis** database (Console → Redis → REST API credentials) and set `UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN`. This moves quota counters, the 90s scan cache, and webhook fulfillment records into Redis — required on serverless/multi-instance since in-memory state is per-lambda. All Redis access uses the REST API with atomic Lua scripts; if Redis is unreachable the app degrades to in-memory state instead of failing.
4. Add the Stripe webhook endpoint for `https://your-domain/api/webhooks/stripe` (`checkout.session.completed`).

### Self-hosted (single instance)

- `npm run build && npm start` behind a reverse proxy. In-memory state is sufficient for one warm instance; still set the Upstash variables if you plan to scale horizontally.

### State model

- Session quota: Redis key `tsn:sess:{sessionId}` (400-day TTL), mutated atomically by Lua scripts so concurrent requests cannot double-spend scans or credits.
- Scan cache: `tsn:cache:{chain}:{address}` (90s TTL — cached views never consume quota).
- Webhook fulfillment: `tsn:fulfill:{checkoutSessionId}` (30-day TTL), written by the verified webhook and exchanged for a signed entitlement at `/api/entitlements`.
- All AI traffic stays server-side; `OPENROUTER_API_KEY` is never sent to the client and no `NEXT_PUBLIC_*` variable carries secrets.
- Stripe webhook endpoint: `POST /api/webhooks/stripe` (needs `checkout.session.completed`).

## Disclaimer

TrapSniffr provides automated on-chain risk analysis. It is not financial advice. Always verify data independently before trading.
