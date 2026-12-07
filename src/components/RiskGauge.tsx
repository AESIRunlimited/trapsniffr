"use client";

import { TIER_ACCENTS } from "@/lib/scoring";
import type { RiskAssessment, RiskTier } from "@/lib/types";

interface RiskGaugeProps {
  score: number;
  tier: RiskTier;
  size?: number;
}

export default function RiskGauge({ score, tier, size = 220 }: RiskGaugeProps) {
  const accent = TIER_ACCENTS[tier];
  const stroke = 14;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const sweep = 0.75;
  const track = circumference * sweep;
  const progress = track * (Math.min(100, Math.max(0, score)) / 100);
  const rotate = 135;

  return (
    <div className="relative inline-flex items-center justify-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-0">
        <g transform={`rotate(${rotate} ${size / 2} ${size / 2})`}>
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke="#1E222D"
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={`${track} ${circumference}`}
          />
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke={accent.color}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={`${progress} ${circumference}`}
            style={{
              filter: `drop-shadow(0 0 10px ${accent.color}66)`,
              transition: "stroke-dasharray 700ms ease-out, stroke 300ms ease",
            }}
          />
        </g>
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span
          className="font-mono text-5xl font-bold ts-glow tabular-nums"
          style={{ color: accent.color }}
        >
          {score}
        </span>
        <span className="mt-1 font-mono text-[11px] uppercase tracking-[0.2em] text-dim">
          / 100
        </span>
        <span
          className="mt-2 rounded-full border px-3 py-0.5 font-mono text-[11px] font-semibold tracking-widest"
          style={{ color: accent.color, borderColor: `${accent.color}55`, background: `${accent.color}14` }}
        >
          {accent.label}
        </span>
      </div>
    </div>
  );
}
