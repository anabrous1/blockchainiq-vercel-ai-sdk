import { BRIEF_URL, EXPECTED_PAYTO, ORACLE_VERIFIER_BASE, USDC_BASE, oraclePriceUrl } from "../src/config.js";
import type { Catalog, MarketBrief, PaymentRequired, SignedPrice } from "../src/x402/types.js";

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

/**
 * Oracle fixtures mirroring the live catalog + 402 challenge probed unpaid
 * on 2026-12-05: the catalog lists the oracle under the templated path
 * `/api/x402/v1/oracle/price/{symbol}` at $0.03, and the cbBTC challenge's
 * Base accept asks for exactly "30000" to the usual recipient.
 */
export const validOracleCatalog: Catalog = {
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
    { id: "oracle-price", method: "GET", path: "/api/x402/v1/oracle/price/{symbol}", price: "$0.03" },
    { id: "event-risk", method: "GET", path: "/api/x402/v1/event-risk", price: "$0.05" },
  ],
};

export const validOracleChallenge: PaymentRequired = {
  x402Version: 2,
  error: "Payment required",
  resource: {
    url: oraclePriceUrl("cbBTC"),
    description:
      "Blockchain IQ: one BIQ Price on Base as a signed oracle report (EIP-712) a contract can verify. The verifier is on Base mainnet.",
    mimeType: "application/json",
    serviceName: "Blockchain IQ",
  },
  accepts: [
    {
      scheme: "exact",
      network: "eip155:8453",
      amount: "30000",
      asset: USDC_BASE,
      payTo: EXPECTED_PAYTO,
      maxTimeoutSeconds: 300,
      extra: { name: "USD Coin", version: "2" },
    },
    {
      scheme: "exact",
      network: "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp",
      amount: "30000",
      asset: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
      payTo: "HJF8qQWbgwHM3yzVSnsGDupTaZ2mfpjwwyzUfgqwvZUu",
      maxTimeoutSeconds: 300,
      extra: { feePayer: "BENrLoUbndxoNMUS5JXApGMtNykLjFXXixMtpDwDR9SP" },
    },
  ],
};

/**
 * A signed price payload in the shape the catalog documents for
 * `oracle-price` (values adapted from the catalog's own example output;
 * the signature is a fixture, not a real one).
 */
export const sampleSignedPrice: SignedPrice = {
  feed: "BIQ_PRICE_BASE:cbBTC/USD",
  symbol: "cbBTC",
  priceUsd: "61970.908395",
  network: "base",
  chainId: 8453,
  verifier: ORACLE_VERIFIER_BASE,
  signer: "0x92AACe6225d11efCa7eCc47e247C588C8B4Ef681",
  report: {
    feedId: "0x5d1c1b9f6a3f0f3f0e6f1d2c3b4a5968778695a4b3c2d1e0f9e8d7c6b5a49382",
    value: "6197090839500",
    decimals: 8,
    observedAt: "1795135808",
    expiresAt: "1795265408",
    metaHash: "0x8f3b2a1c0d9e8f7a6b5c4d3e2f1a0b9c8d7e6f5a4b3c2d1e0f9a8b7c6d5e4f3a",
  },
  signature: "0x" + "ab".repeat(65),
  check: { decision: "sign", concerns: [], review: null },
  howToVerify: "Call BIQVerifier.verify(report, signature) or isValid(report, signature) at `verifier` on the named network.",
};

export const signedPriceResponseBody = {
  source: "Blockchain IQ",
  disclaimer: "Market data and analysis, not investment advice.",
  terms: "https://www.blockchainiq.co/terms",
  data: sampleSignedPrice,
};
