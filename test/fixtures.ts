import { BRIEF_URL, EXPECTED_PAYTO, USDC_BASE } from "../src/config.js";
import type { Catalog, MarketBrief, PaymentRequired } from "../src/x402/types.js";

/** Fixtures mirroring the live catalog + 402 challenge verified 2026-11-28. */

export const validCatalog: Catalog = {
  x402Version: 2,
  network: "eip155:8453",
  asset: "USDC",
  paymentRails: [
    { network: "eip155:8453", networkName: "base", asset: "USDC", payTo: EXPECTED_PAYTO },
    {
      network: "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp",
      networkName: "solana",
      asset: "USDC",
      assetAddress: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
      payTo: "473o2o4QaubXvvAFr9jikTCEirA6xhpzMSBxJpbTocLf",
    },
  ],
  data: [
    { id: "brief", method: "GET", path: "/api/x402/v1/brief", price: "$0.01" },
    { id: "event-risk", method: "GET", path: "/api/x402/v1/event-risk", price: "$0.05" },
  ],
};

export const validChallenge: PaymentRequired = {
  x402Version: 2,
  error: "Payment required",
  resource: { url: BRIEF_URL, mimeType: "application/json" },
  accepts: [
    {
      scheme: "exact",
      network: "eip155:8453",
      amount: "10000",
      asset: USDC_BASE,
      payTo: EXPECTED_PAYTO,
      maxTimeoutSeconds: 300,
      extra: { name: "USD Coin", version: "2" },
    },
    {
      scheme: "exact",
      network: "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp",
      amount: "10000",
      asset: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
      payTo: "473o2o4QaubXvvAFr9jikTCEirA6xhpzMSBxJpbTocLf",
      maxTimeoutSeconds: 300,
      extra: { feePayer: "BENrLoUbndxoNMUS5JXApGMtNykLjFXXixMtpDwDR9SP" },
    },
  ],
};

export const sampleBrief: MarketBrief = {
  asOf: "2026-11-28T02:00:00.000Z",
  coins: [
    { coinId: "bitcoin", symbol: "btc", price: 91000, change24h: 1.5, change7d: 3.2, change30d: 6.1, marketCapRank: 1, priceSource: "coingecko" },
    { coinId: "ethereum", symbol: "eth", price: 3050, change24h: -2.4, change7d: -5.0, change30d: -9.3, marketCapRank: 2, priceSource: "coingecko" },
    { coinId: "solana", symbol: "sol", price: 142, change24h: 4.8, change7d: -1.2, change30d: -6.4, marketCapRank: 5, priceSource: "coingecko" },
    { coinId: "ripple", symbol: "xrp", price: 2.2, change24h: -0.6, change7d: 1.1, change30d: 2.9, marketCapRank: 4, priceSource: "biq" },
  ],
  events: [
    { date: "2026-11-28", time: "08:30", title: "Producer Price Index (PPI)", category: "Macro", importance: 3 },
    { date: "2026-11-29", time: "14:00", title: "FOMC Minutes", category: "Monetary", importance: 2 },
  ],
  flags: ["1 high-importance event in the next 48h: Producer Price Index (PPI) (2026-11-28 08:30 ET)"],
};

export const briefResponseBody = {
  source: "Blockchain IQ",
  disclaimer: "Market data and analysis, not investment advice.",
  terms: "https://www.blockchainiq.co/terms",
  flagCount: sampleBrief.flags.length,
  eventCount: sampleBrief.events.length,
  data: sampleBrief,
};
