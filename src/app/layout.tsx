import type { Metadata, Viewport } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import "./globals.css";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

const jetbrains = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-jetbrains",
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL || "https://trapsniffr.com"),
  title: {
    default: "TrapSniffr — Sniff out honeypots and rug vectors in real time",
    template: "%s | TrapSniffr",
  },
  description:
    "TrapSniffr runs parallel honeypot simulations, liquidity lock audits, and authority checks across 10+ chains — delivering a deterministic 0–100 Risk Score and plain-English breakdown in seconds.",
  applicationName: "TrapSniffr",
  keywords: [
    "honeypot checker",
    "rug pull checker",
    "token risk score",
    "web3 security",
    "multi-chain token scanner",
  ],
  openGraph: {
    title: "TrapSniffr",
    description:
      "Any token on 10+ chains scored 0–100 before you trade. Deterministic honeypot, rug-pull and market forensics.",
    siteName: "TrapSniffr",
    type: "website",
  },
  robots: { index: true, follow: true },
};

export const viewport: Viewport = {
  themeColor: "#040404",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`${inter.variable} ${jetbrains.variable}`}>
      <body className="font-sans bg-void text-ink">{children}</body>
    </html>
  );
}
