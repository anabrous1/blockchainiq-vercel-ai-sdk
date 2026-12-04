/**
 * Minimal local typings for the x402 v2 wire format, matching the live
 * BlockchainIQ challenge. We model the parts the payment guard inspects;
 * the official @x402 packages handle payload construction and encoding.
 */

/** One entry of the `accepts` array in a 402 challenge. */
export interface PaymentRequirements {
  scheme: string;
  network: string;
  /** Atomic amount as a decimal string, e.g. "10000" for $0.01 USDC. */
  amount: string;
  /** Token contract (EVM) or mint (Solana). */
  asset: string;
  payTo: string;
  maxTimeoutSeconds: number;
  extra?: Record<string, unknown>;
}

/** Decoded PAYMENT-REQUIRED header (x402 v2). */
export interface PaymentRequired {
  x402Version: number;
  error?: string;
  resource: {
    url: string;
    description?: string;
    mimeType?: string;
    serviceName?: string;
  };
  accepts: PaymentRequirements[];
}

/** Shape of the free catalog at GET /api/x402/v1 (only the fields we use). */
export interface Catalog {
  x402Version: number;
  network: string;
  asset: string;
  paymentRails: Array<{
    network: string;
    networkName?: string;
    asset: string;
    assetAddress?: string;
    payTo: string;
  }>;
  data: Array<{
    id: string;
    method: string;
    path: string;
    price: string;
  }>;
}

/** Settlement proof decoded from the PAYMENT-RESPONSE header after a paid call. */
export interface Settlement {
  success: boolean;
  /** On-chain settlement transaction hash (Base). */
  transaction: string;
  network: string;
  payer: string;
}

/** What one successful purchase of the market brief returns. */
export interface BriefPurchase {
  /** The brief payload (`data` member of the API response). */
  brief: MarketBrief;
  settlement: Settlement | null;
  /** Atomic USDC actually authorized for this call. */
  amountAtomic: bigint;
  payTo: string;
}

/**
 * One BIQ Signed Oracle report, as documented in the catalog's `returns`
 * field for `oracle-price` (and the example output carried in the live 402
 * challenge, probed 2026-12-05). `value` is `priceUsd` scaled by
 * 10^decimals; `value`, `observedAt` and `expiresAt` are decimal strings.
 * The `report` + `signature` pair is what a contract checks on-chain with
 * `BIQVerifier.verify(report, signature)` at `verifier`.
 */
export interface SignedPriceReport {
  feedId: string;
  value: string;
  decimals: number;
  observedAt: string;
  expiresAt: string;
  metaHash: string;
}

export interface SignedPrice {
  feed: string;
  symbol: string;
  priceUsd: string;
  network: string;
  chainId: number;
  /** BIQVerifier contract address on the named network. */
  verifier: string;
  /** ECDSA signer of the report. */
  signer: string;
  report: SignedPriceReport;
  /** 65-byte ECDSA signature over the report. */
  signature: string;
  meta?: string;
  check?: { decision: string; concerns: string[]; review: unknown };
  howToVerify?: string;
  digest?: string;
  /** Post-quantum co-signatures (ML-DSA-65, SLH-DSA-SHA2-128f) over `digest`. */
  pq?: unknown;
}

/** What one successful purchase of a signed oracle price returns. */
export interface SignedPricePurchase {
  /** The signed price payload (`data` member of the API response), as sent. */
  price: SignedPrice;
  settlement: Settlement | null;
  /** Atomic USDC actually authorized for this call. */
  amountAtomic: bigint;
  payTo: string;
}

export interface BriefCoin {
  coinId: string;
  symbol: string;
  price: number;
  change24h: number;
  change7d: number;
  change30d: number;
  marketCapRank: number;
  priceSource: string;
}

export interface BriefEvent {
  date: string;
  time: string | null;
  title: string;
  category: string;
  importance: number;
}

export interface MarketBrief {
  asOf: string;
  coins: BriefCoin[];
  events: BriefEvent[];
  flags: string[];
}
