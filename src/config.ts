import { ConfigError } from "./errors.js";

/**
 * Static facts about the BlockchainIQ x402 API, verified against the live
 * catalog (https://www.blockchainiq.co/api/x402/v1) and a live 402 challenge
 * for the brief resource on 2026-11-28. The payment guard re-checks the
 * catalog at runtime before any signature, so a silent change on the server
 * side stops the payment instead of following it.
 */

export const API_BASE = "https://www.blockchainiq.co";
export const CATALOG_URL = `${API_BASE}/api/x402/v1`;
export const BRIEF_URL = `${API_BASE}/api/x402/v1/brief`;

/**
 * The BIQ Signed Oracle price resource. The catalog lists it under the
 * templated path `/api/x402/v1/oracle/price/{symbol}` at $0.03; the unpaid
 * probe on 2026-12-05 confirmed the concrete challenge for cbBTC (Base
 * accept: amount "30000", the catalog payTo, USDC, 300s window).
 */
export const ORACLE_SYMBOLS = ["cbBTC", "WETH"] as const;
export type OracleSymbol = (typeof ORACLE_SYMBOLS)[number];
export const oraclePriceUrl = (symbol: OracleSymbol): string =>
  `${API_BASE}/api/x402/v1/oracle/price/${symbol}`;

/**
 * The BIQVerifier contract on Base mainnet. Signed oracle reports are
 * verified on-chain against it (`BIQVerifier.verify(report, signature)`);
 * this SDK returns the report + signature untouched and does not attempt
 * off-chain verification (the report's EIP-712 domain is the verifier's
 * own business, not something to re-implement from a JSON example).
 */
export const ORACLE_VERIFIER_BASE = "0x1ab62916a7978d7d700930bc9176533ce16bd330" as const;

/**
 * Listing Partner attribution (partner agreement with BlockchainIQ,
 * confirmed live 2026-12-02: partner-check answers recognized: true).
 * Every request this code sends to the x402 API carries the header
 * `x-biq-partner: anabrous1`; paid calls carrying the tag are credited
 * to the partner at 10% of gross. The tag never changes the price.
 * Links to the catalog on web pages use `?partner=anabrous1` instead.
 */
export const PARTNER_TAG = "anabrous1";
export const PARTNER_HEADER = "x-biq-partner";

/** Base mainnet, CAIP-2 form as used by x402 v2. */
export const BASE_NETWORK = "eip155:8453";
export const BASE_CHAIN_ID = 8453;

/** Circle's official USDC contract on Base. */
export const USDC_BASE = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913" as const;

/** BlockchainIQ's payment recipient on Base, as listed in the live catalog. */
export const EXPECTED_PAYTO = "0x617dA9383fbA67e86137BC4924b8b7E400fB7C9e" as const;

/** The brief costs $0.01 = 10_000 USDC atomic units. This is also the default cap. */
export const BRIEF_PRICE_ATOMIC = 10_000n;

/** A signed oracle price costs $0.03 = 30_000 USDC atomic units. */
export const ORACLE_PRICE_ATOMIC = 30_000n;

/** EIP-712 domain fields of USDC on Base, as advertised in the 402 challenge. */
export const USDC_EIP712_NAME = "USD Coin";
export const USDC_EIP712_VERSION = "2";

/** Longest validity window we accept for one authorization (seconds). */
export const MAX_TIMEOUT_SECONDS = 300;

export interface AppConfig {
  /** EOA private key that pays for briefs. Read from env, never logged. */
  privateKey: `0x${string}`;
  llmApiKey: string;
  llmBaseUrl: string;
  llmModel: string;
  /** Hard per-call ceiling in USDC atomic units. */
  maxPaymentAtomic: bigint;
}

function requireEnv(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name]?.trim();
  if (!value) {
    throw new ConfigError(
      `Missing ${name}. Copy .env.example to .env and fill it in (see README "Setup").`,
    );
  }
  return value;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const privateKey = requireEnv(env, "PRIVATE_KEY");
  if (!/^0x[0-9a-fA-F]{64}$/.test(privateKey)) {
    throw new ConfigError("PRIVATE_KEY must be a 0x-prefixed 32-byte hex string.");
  }
  const capRaw = env.MAX_PAYMENT_ATOMIC?.trim();
  let maxPaymentAtomic = BRIEF_PRICE_ATOMIC;
  if (capRaw) {
    if (!/^[0-9]+$/.test(capRaw)) {
      throw new ConfigError("MAX_PAYMENT_ATOMIC must be a non-negative integer (atomic USDC units).");
    }
    maxPaymentAtomic = BigInt(capRaw);
  }
  return {
    privateKey: privateKey as `0x${string}`,
    llmApiKey: requireEnv(env, "LLM_API_KEY"),
    llmBaseUrl: env.LLM_BASE_URL?.trim() || "https://api.openai.com/v1",
    llmModel: env.LLM_MODEL?.trim() || "gpt-4o-mini",
    maxPaymentAtomic,
  };
}
