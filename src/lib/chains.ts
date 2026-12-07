import { z } from "zod";

export type ChainFamily =
  | "evm"
  | "solana"
  | "bitcoin"
  | "sui"
  | "aptos"
  | "ton"
  | "tron"
  | "xrpl"
  | "stellar"
  | "cardano";

export interface ChainConfig {
  id: string;
  label: string;
  family: ChainFamily;
  evmChainId?: number;
  goPlusChainId?: number;
  dexScreenerChainId?: string;
  regex: RegExp;
  example: string;
  notes: string;
}

export const CHAINS: ChainConfig[] = [
  {
    id: "ethereum",
    label: "Ethereum",
    family: "evm",
    evmChainId: 1,
    goPlusChainId: 1,
    dexScreenerChainId: "ethereum",
    regex: /^0x[a-fA-F0-9]{40}$/,
    example: "0xdAC17F958D2ee523a2206206994597C13D831ec7",
    notes: "GoPlus Security v1 + DexScreener",
  },
  {
    id: "base",
    label: "Base",
    family: "evm",
    evmChainId: 8453,
    goPlusChainId: 8453,
    dexScreenerChainId: "base",
    regex: /^0x[a-fA-F0-9]{40}$/,
    example: "0x532f27101965dd16442E59d40670FaF5eBB142E4",
    notes: "GoPlus Security v1 + DexScreener",
  },
  {
    id: "bnb",
    label: "BNB Chain",
    family: "evm",
    evmChainId: 56,
    goPlusChainId: 56,
    dexScreenerChainId: "bsc",
    regex: /^0x[a-fA-F0-9]{40}$/,
    example: "0x0E09FaBB73Bd3Ade0a17ECC321fD13a19e81cE82",
    notes: "GoPlus Security v1 + DexScreener",
  },
  {
    id: "arbitrum",
    label: "Arbitrum One",
    family: "evm",
    evmChainId: 42161,
    goPlusChainId: 42161,
    dexScreenerChainId: "arbitrum",
    regex: /^0x[a-fA-F0-9]{40}$/,
    example: "0x912CE59144191C1204E64559FE8253a0e49E6548",
    notes: "GoPlus Security v1 + DexScreener",
  },
  {
    id: "polygon",
    label: "Polygon PoS",
    family: "evm",
    evmChainId: 137,
    goPlusChainId: 137,
    dexScreenerChainId: "polygon",
    regex: /^0x[a-fA-F0-9]{40}$/,
    example: "0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359",
    notes: "GoPlus Security v1 + DexScreener",
  },
  {
    id: "optimism",
    label: "Optimism",
    family: "evm",
    evmChainId: 10,
    goPlusChainId: 10,
    dexScreenerChainId: "optimism",
    regex: /^0x[a-fA-F0-9]{40}$/,
    example: "0x4200000000000000000000000000000000000006",
    notes: "GoPlus Security v1 + DexScreener",
  },
  {
    id: "avalanche",
    label: "Avalanche C-Chain",
    family: "evm",
    evmChainId: 43114,
    goPlusChainId: 43114,
    dexScreenerChainId: "avalanche",
    regex: /^0x[a-fA-F0-9]{40}$/,
    example: "0xB31f66AA3C1e785363F0875A1B74E27b85FD04c7",
    notes: "GoPlus Security v1 + DexScreener",
  },
  {
    id: "solana",
    label: "Solana",
    family: "solana",
    dexScreenerChainId: "solana",
    regex: /^[1-9A-HJ-NP-Za-km-z]{32,44}$/,
    example: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
    notes: "GoPlus Solana + RugCheck + DexScreener",
  },
  {
    id: "sui",
    label: "Sui",
    family: "sui",
    dexScreenerChainId: "sui",
    regex: /^0x[a-fA-F0-9]{64}$/,
    example:
      "0x2bd7e1d7d4d023d9bd575bfba2e4f4f2d3f2f0ddad2c1f4e3e2f0a3d4b5c6d7e",
    notes: "GoPlus Sui + DexScreener",
  },
  {
    id: "bitcoin",
    label: "Bitcoin (Runes / BRC-20 / Ordinals)",
    family: "bitcoin",
    regex: /^(bc1[a-z0-9]{11,71}|[13][a-km-zA-HJ-NP-Z1-9]{25,34}|[a-zA-Z.•]{3,32})$/,
    example: "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq",
    notes: "No public security API indexed yet — coverage penalty applies",
  },
  {
    id: "aptos",
    label: "Aptos",
    family: "aptos",
    regex: /^0x[a-fA-F0-9]{1,64}$/,
    example: "0x1",
    notes: "No public security API indexed yet — coverage penalty applies",
  },
  {
    id: "ton",
    label: "TON",
    family: "ton",
    dexScreenerChainId: "ton",
    regex: /^-?[0-9]+$|^-?[EU][A-Za-z0-9_-]{46,48}$/,
    example: "EQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
    notes: "DexScreener market data only — security APIs not indexed yet",
  },
  {
    id: "tron",
    label: "Tron",
    family: "tron",
    dexScreenerChainId: "tron",
    regex: /^T[1-9A-HJ-NP-Za-km-z]{33}$/,
    example: "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t",
    notes: "DexScreener market data only — security APIs not indexed yet",
  },
  {
    id: "xrpl",
    label: "XRP Ledger",
    family: "xrpl",
    regex: /^r[1-9A-HJ-NP-Za-km-z]{24,34}$/,
    example: "rfmYEnG7jNQrrSp27UbjKs9S12QY5Nq8BB",
    notes: "No public security API indexed yet — coverage penalty applies",
  },
  {
    id: "stellar",
    label: "Stellar",
    family: "stellar",
    regex: /^G[A-Z2-7]{55}$/,
    example:
      "GA5XIGA5C7FBPTVJWSVHRRJE2sVQPEQGKAIOTUZQHKDUT4CJ3VZFBKE2",
    notes: "No public security API indexed yet — coverage penalty applies",
  },
  {
    id: "cardano",
    label: "Cardano (native asset)",
    family: "cardano",
    regex: /^[0-9a-fA-F]{56}[0-9a-fA-F]*$/,
    example:
      "29d222ce763685e4a678122c3d8b352e5f6f9e7fb3e6e4a3d5c2b1a0f8e7d6c5",
    notes: "No public security API indexed yet — coverage penalty applies",
  },
];

export const CHAIN_IDS = CHAINS.map((c) => c.id);

export const chainByIdSchema = z
  .string()
  .refine((v) => CHAIN_IDS.includes(v), {
    message: `Unknown chain. Supported: ${CHAIN_IDS.join(", ")}`,
  });

export function getChain(id: string): ChainConfig | undefined {
  return CHAINS.find((c) => c.id === id);
}

export interface DetectionResult {
  primary: ChainConfig;
  alternates: ChainConfig[];
}

/**
 * Auto-detect candidate chains for an address. Detection order is chosen to
 * resolve format overlaps deterministically: EVM 20-byte addresses win over
 * Sui/Aptos 32-byte hex; Solana base58 is checked before Tron / XRPL which
 * share the base58 alphabet.
 */
export function detectChains(address: string): DetectionResult | null {
  const trimmed = address.trim();
  if (trimmed.length === 0 || trimmed.length > 120) return null;

  const matches: ChainConfig[] = CHAINS.filter((c) => c.regex.test(trimmed));
  if (matches.length === 0) return null;

  const priority: Record<string, number> = {
    ethereum: 1,
    base: 1,
    bnb: 1,
    arbitrum: 1,
    polygon: 1,
    optimism: 1,
    avalanche: 1,
    stellar: 2,
    bitcoin: 2,
    tron: 3,
    xrpl: 3,
    ton: 4,
    cardano: 5,
    solana: 6,
    sui: 8,
    aptos: 9,
  };

  const ordered = [...matches].sort((a, b) => {
    const pa = priority[a.id] ?? 50;
    const pb = priority[b.id] ?? 50;
    return pa - pb;
  });

  const primary = ordered[0] as ChainConfig;
  return { primary, alternates: ordered.slice(1) };
}

/**
 * Strict per-chain address validation. Trims input, checks total length
 * before running any regex, and verifies the address matches the declared
 * chain's format when a chain is pinned.
 */
export function validateAddress(address: string, chainId?: string): {
  ok: boolean;
  normalized: string;
  chain: ChainConfig | null;
  detected: DetectionResult | null;
  error?: string;
} {
  const trimmed = address.trim();
  if (!trimmed) {
    return { ok: false, normalized: "", chain: null, detected: null, error: "Paste a token address first." };
  }
  if (trimmed.length > 120 || /[\s/\\?%#&<>;"']/.test(trimmed)) {
    return {
      ok: false,
      normalized: "",
      chain: null,
      detected: null,
      error: "That does not look like a valid token address.",
    };
  }

  const detected = detectChains(trimmed);
  if (chainId && chainId !== "auto") {
    const chain = getChain(chainId);
    if (!chain) {
      return { ok: false, normalized: trimmed, chain: null, detected, error: `Unsupported chain: ${chainId}` };
    }
    if (!chain.regex.test(trimmed)) {
      return {
        ok: false,
        normalized: trimmed,
        chain,
        detected,
        error: `"${trimmed.slice(0, 12)}…" is not a valid ${chain.label} address.`,
      };
    }
    return { ok: true, normalized: trimmed, chain, detected };
  }

  if (!detected) {
    return {
      ok: false,
      normalized: trimmed,
      chain: null,
      detected: null,
      error: "Could not auto-detect the chain. Pick one manually and try again.",
    };
  }
  return { ok: true, normalized: trimmed, chain: detected.primary, detected };
}
