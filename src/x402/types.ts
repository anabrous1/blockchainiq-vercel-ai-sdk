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
