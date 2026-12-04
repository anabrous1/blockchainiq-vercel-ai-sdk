import { decodePaymentResponseHeader, encodePaymentSignatureHeader } from "@x402/core/http";
import type { PaymentPayload } from "@x402/core/types";
import { ExactEvmScheme } from "@x402/evm/exact/client";
import type { ClientEvmSigner } from "@x402/evm";
import { privateKeyToAccount } from "viem/accounts";
import {
  BRIEF_URL,
  CATALOG_URL,
  PARTNER_HEADER,
  PARTNER_TAG,
  oraclePriceUrl,
  type OracleSymbol,
} from "../config.js";
import { NetworkError, PaymentError } from "../errors.js";
import { findCatalogEntry, verifyAuthorization, verifyChallenge } from "./guard.js";
import type {
  BriefPurchase,
  Catalog,
  MarketBrief,
  PaymentRequired,
  PaymentRequirements,
  Settlement,
  SignedPrice,
  SignedPricePurchase,
} from "./types.js";

/**
 * The buying flow for one market brief:
 *
 *   GET catalog ──► GET /brief (unpaid) ──► 402 + PAYMENT-REQUIRED
 *        │                                        │
 *        └────────► payment guard (layer 1) ◄─────┘
 *                             │ approved requirements only
 *              sign ONE EIP-3009 authorization (guard layer 2 at signing)
 *                             │
 *              GET /brief + PAYMENT-SIGNATURE ──► 200 + PAYMENT-RESPONSE
 *
 * Invariants:
 *  - Redirects are never followed on any request in this flow.
 *  - Exactly one authorization is created per purchase. If the paid request
 *    fails for any reason, we stop and report — there is no retry, paid or
 *    otherwise, anywhere in this file.
 *  - The signer is only ever constructed *after* the guard has approved the
 *    challenge, and it re-verifies the typed data at the moment of signing.
 */

export type FetchFn = typeof fetch;

export interface PayerDeps {
  fetchFn?: FetchFn;
  maxAmountAtomic: bigint;
  /** Builds the x402 payment payload for guard-approved requirements. */
  createPayload: (paymentRequired: PaymentRequired, approved: PaymentRequirements) => Promise<PaymentPayload>;
  nowSeconds?: () => number;
}

async function fetchNoRedirect(fetchFn: FetchFn, url: string, init: RequestInit = {}): Promise<Response> {
  // Every request in this flow goes to the BlockchainIQ x402 API, so the
  // Listing Partner header rides on all of them (catalog, challenge, paid).
  // Call sites in this file pass headers as plain records; keep that shape.
  const headers = { ...(init.headers as Record<string, string> | undefined), [PARTNER_HEADER]: PARTNER_TAG };
  let response: Response;
  try {
    response = await fetchFn(url, { ...init, headers, redirect: "manual" });
  } catch (cause) {
    throw new NetworkError(`Request to ${url} failed before any response.`, { cause });
  }
  if (response.status >= 300 && response.status < 400) {
    throw new NetworkError(
      `Refusing to follow a redirect (HTTP ${response.status}) from ${url}. ` +
        `Payment flows must not be redirected.`,
    );
  }
  return response;
}

export async function fetchCatalog(fetchFn: FetchFn = fetch): Promise<Catalog> {
  const response = await fetchNoRedirect(fetchFn, CATALOG_URL);
  if (!response.ok) throw new NetworkError(`Catalog request failed with HTTP ${response.status}.`);
  return (await response.json()) as Catalog;
}

function decodeChallengeHeader(raw: string): PaymentRequired {
  const json = Buffer.from(raw, "base64").toString("utf8");
  return JSON.parse(json) as PaymentRequired;
}

/** Probe the brief resource and return its decoded 402 challenge. No payment. */
export async function fetchBriefChallenge(
  fetchFn: FetchFn = fetch,
): Promise<{ paymentRequired: PaymentRequired; catalog: Catalog }> {
  const catalog = await fetchCatalog(fetchFn);
  const response = await fetchNoRedirect(fetchFn, BRIEF_URL);
  if (response.status === 200) {
    throw new PaymentError(
      "The brief endpoint answered 200 without demanding payment. No paid call was made, " +
        "so there is nothing to submit as a paid-call entry.",
    );
  }
  if (response.status !== 402) {
    throw new NetworkError(`Expected HTTP 402 from ${BRIEF_URL}, got ${response.status}.`);
  }
  const header = response.headers.get("payment-required");
  if (header) return { paymentRequired: decodeChallengeHeader(header), catalog };
  // Fallback: some servers put the challenge in the JSON body instead.
  const body = (await response.json().catch(() => null)) as PaymentRequired | null;
  if (body && Array.isArray(body.accepts)) return { paymentRequired: body, catalog };
  throw new NetworkError("HTTP 402 response carried no decodable PAYMENT-REQUIRED challenge.");
}

export interface InspectedChallenge {
  requirements: PaymentRequirements;
  catalogPrice: string;
}

/** Guard layer 1 only — verifies a live challenge end to end, signs nothing. */
export async function inspectBriefChallenge(
  deps: { fetchFn?: FetchFn; maxAmountAtomic: bigint },
): Promise<InspectedChallenge> {
  const { paymentRequired, catalog } = await fetchBriefChallenge(deps.fetchFn ?? fetch);
  const requirements = verifyChallenge({
    paymentRequired,
    resourceUrl: BRIEF_URL,
    catalog,
    maxAmountAtomic: deps.maxAmountAtomic,
  });
  const listed = catalog.data.find((d) => d.path === new URL(BRIEF_URL).pathname);
  return { requirements, catalogPrice: listed?.price ?? "unknown" };
}

function parseBriefBody(body: unknown): MarketBrief {
  const data = (body as { data?: unknown })?.data as MarketBrief | undefined;
  if (!data || !Array.isArray(data.coins) || !Array.isArray(data.events) || !Array.isArray(data.flags)) {
    throw new PaymentError("Paid call returned 200 but the body is not a market brief.", true);
  }
  return data;
}

function parseSettlement(response: Response): Settlement | null {
  const header = response.headers.get("payment-response") ?? response.headers.get("x-payment-response");
  if (!header) return null;
  try {
    const settled = decodePaymentResponseHeader(header);
    return {
      success: settled.success,
      transaction: settled.transaction,
      network: settled.network,
      payer: settled.payer ?? "",
    };
  } catch {
    return null;
  }
}

/** Buy one market brief. Creates exactly one payment authorization. */
export async function buyBrief(deps: PayerDeps): Promise<BriefPurchase> {
  const fetchFn = deps.fetchFn ?? fetch;

  const { paymentRequired, catalog } = await fetchBriefChallenge(fetchFn);
  const approved = verifyChallenge({
    paymentRequired,
    resourceUrl: BRIEF_URL,
    catalog,
    maxAmountAtomic: deps.maxAmountAtomic,
  });

  // The single authorization for this purchase is created here — after the
  // guard, never before, and never again in this call.
  const payload = await deps.createPayload(paymentRequired, approved);
  const signatureHeader = encodePaymentSignatureHeader(payload);

  const paid = await fetchNoRedirect(fetchFn, BRIEF_URL, {
    headers: { "PAYMENT-SIGNATURE": signatureHeader },
  }).catch((cause: unknown) => {
    if (cause instanceof NetworkError) {
      throw new PaymentError(
        `The paid request failed after the authorization was signed (${cause.message}). ` +
          `The authorization may still settle — check the wallet before doing anything else. ` +
          `This code will not sign a second one.`,
        true,
      );
    }
    throw cause;
  });
  if (!paid.ok) {
    throw new PaymentError(
      `Paid request was answered with HTTP ${paid.status} after the authorization was signed. ` +
        `Not retrying: check the settlement status from the wallet side first.`,
      true,
    );
  }

  const brief = parseBriefBody(await paid.json());
  return {
    brief,
    settlement: parseSettlement(paid),
    amountAtomic: BigInt(approved.amount),
    payTo: approved.payTo,
  };
}

/**
 * Build the production payload creator: the official @x402 EVM exact scheme
 * over a guarded signer. The signer's signTypedData runs guard layer 2 on
 * the exact authorization before the real account signs it.
 */
export function createProductionPayloadCreator(
  privateKey: `0x${string}`,
  approved: { current: PaymentRequirements | null },
): PayerDeps["createPayload"] {
  const account = privateKeyToAccount(privateKey);

  const guardedSigner: ClientEvmSigner = {
    address: account.address,
    signTypedData: async ({ domain, types, primaryType, message }) => {
      const expected = approved.current;
      if (!expected) throw new Error("Refusing to sign: no guard-approved requirements in scope.");
      if (primaryType !== "TransferWithAuthorization") {
        throw new Error(`Refusing to sign unexpected primary type ${primaryType}.`);
      }
      const d = domain as { chainId?: unknown; verifyingContract?: unknown };
      const m = message as Record<string, unknown>;
      verifyAuthorization({
        authorization: {
          from: String(m.from ?? ""),
          to: String(m.to ?? ""),
          value: String(m.value ?? ""),
          validAfter: String(m.validAfter ?? ""),
          validBefore: String(m.validBefore ?? ""),
          nonce: String(m.nonce ?? ""),
        },
        expected,
        domainChainId: Number(d.chainId),
        domainContract: String(d.verifyingContract ?? ""),
        nowSeconds: Math.floor(Date.now() / 1000),
      });
      return account.signTypedData({
        domain,
        types,
        primaryType,
        message,
      } as Parameters<typeof account.signTypedData>[0]);
    },
  };

  const scheme = new ExactEvmScheme(guardedSigner);
  return async (_paymentRequired, requirements) => {
    approved.current = requirements;
    try {
      const result = await scheme.createPaymentPayload(2, requirements as never, {
        maxAmountPerPayment: requirements.amount,
      });
      return {
        x402Version: 2,
        accepted: requirements as never,
        payload: result.payload as Record<string, unknown>,
        ...(result.extensions ? { extensions: result.extensions } : {}),
      } as PaymentPayload;
    } finally {
      approved.current = null;
    }
  };
}

/** Convenience wrapper used by the CLI: one wallet, repeatable purchases. */
export function createBriefBuyer(privateKey: `0x${string}`, maxAmountAtomic: bigint) {
  const approved: { current: PaymentRequirements | null } = { current: null };
  const createPayload = createProductionPayloadCreator(privateKey, approved);
  return {
    buy: () => buyBrief({ maxAmountAtomic, createPayload }),
    address: privateKeyToAccount(privateKey).address,
  };
}

/**
 * The same buying flow for one BIQ Signed Oracle price ($0.03):
 *
 *   GET catalog ──► GET /oracle/price/{symbol} (unpaid) ──► 402 challenge
 *        │                                                       │
 *        └────────► payment guard (layer 1) ◄────────────────────┘
 *                             │ approved requirements only
 *              sign ONE EIP-3009 authorization (guard layer 2 at signing)
 *                             │
 *              GET /oracle/price/{symbol} + PAYMENT-SIGNATURE ──► 200
 *
 * The guard anchors the challenge to the catalog's templated oracle entry
 * (`/api/x402/v1/oracle/price/{symbol}`, $0.03) — the challenge amount must
 * equal that listed price exactly, so the $0.03 ceiling is the catalog's
 * own price, not a number this file merely hopes for. The signed payload
 * is returned exactly as the API sent it; verification of the report is
 * the verifier contract's job on-chain, not this client's.
 */

/** Probe one oracle price resource and return its decoded 402 challenge. No payment. */
export async function fetchSignedPriceChallenge(
  fetchFn: FetchFn = fetch,
  symbol: OracleSymbol,
): Promise<{ paymentRequired: PaymentRequired; catalog: Catalog }> {
  const url = oraclePriceUrl(symbol);
  const catalog = await fetchCatalog(fetchFn);
  const response = await fetchNoRedirect(fetchFn, url);
  if (response.status === 200) {
    throw new PaymentError(
      "The signed price endpoint answered 200 without demanding payment. No paid call was made, " +
        "so there is nothing to submit as a paid-call entry.",
    );
  }
  if (response.status !== 402) {
    throw new NetworkError(`Expected HTTP 402 from ${url}, got ${response.status}.`);
  }
  const header = response.headers.get("payment-required");
  if (header) return { paymentRequired: decodeChallengeHeader(header), catalog };
  // Fallback: some servers put the challenge in the JSON body instead.
  const body = (await response.json().catch(() => null)) as PaymentRequired | null;
  if (body && Array.isArray(body.accepts)) return { paymentRequired: body, catalog };
  throw new NetworkError("HTTP 402 response carried no decodable PAYMENT-REQUIRED challenge.");
}

/** Guard layer 1 only — verifies a live oracle challenge end to end, signs nothing. */
export async function inspectSignedPriceChallenge(
  deps: { fetchFn?: FetchFn; maxAmountAtomic: bigint },
  symbol: OracleSymbol,
): Promise<InspectedChallenge> {
  const { paymentRequired, catalog } = await fetchSignedPriceChallenge(deps.fetchFn ?? fetch, symbol);
  const requirements = verifyChallenge({
    paymentRequired,
    resourceUrl: oraclePriceUrl(symbol),
    catalog,
    maxAmountAtomic: deps.maxAmountAtomic,
  });
  const listed = findCatalogEntry(catalog, new URL(oraclePriceUrl(symbol)).pathname);
  return { requirements, catalogPrice: listed?.price ?? "unknown" };
}

function parseSignedPriceBody(body: unknown, symbol: OracleSymbol): SignedPrice {
  const data = (body as { data?: unknown })?.data as SignedPrice | undefined;
  const report = data?.report as SignedPrice["report"] | undefined;
  if (
    !data ||
    typeof data.priceUsd !== "string" ||
    typeof data.signature !== "string" ||
    !report ||
    typeof report.value !== "string" ||
    typeof report.decimals !== "number"
  ) {
    throw new PaymentError("Paid call returned 200 but the body is not a signed price report.", true);
  }
  if (data.symbol !== symbol) {
    throw new PaymentError(
      `Paid call returned a signed price for ${data.symbol ?? "<none>"}, not the requested ${symbol}.`,
      true,
    );
  }
  return data;
}

/** Buy one signed oracle price. Creates exactly one payment authorization. */
export async function buySignedPrice(deps: PayerDeps, symbol: OracleSymbol): Promise<SignedPricePurchase> {
  const fetchFn = deps.fetchFn ?? fetch;
  const url = oraclePriceUrl(symbol);

  const { paymentRequired, catalog } = await fetchSignedPriceChallenge(fetchFn, symbol);
  const approved = verifyChallenge({
    paymentRequired,
    resourceUrl: url,
    catalog,
    maxAmountAtomic: deps.maxAmountAtomic,
  });

  // The single authorization for this purchase is created here — after the
  // guard, never before, and never again in this call.
  const payload = await deps.createPayload(paymentRequired, approved);
  const signatureHeader = encodePaymentSignatureHeader(payload);

  const paid = await fetchNoRedirect(fetchFn, url, {
    headers: { "PAYMENT-SIGNATURE": signatureHeader },
  }).catch((cause: unknown) => {
    if (cause instanceof NetworkError) {
      throw new PaymentError(
        `The paid request failed after the authorization was signed (${cause.message}). ` +
          `The authorization may still settle — check the wallet before doing anything else. ` +
          `This code will not sign a second one.`,
        true,
      );
    }
    throw cause;
  });
  if (!paid.ok) {
    throw new PaymentError(
      `Paid request was answered with HTTP ${paid.status} after the authorization was signed. ` +
        `Not retrying: check the settlement status from the wallet side first.`,
      true,
    );
  }

  const price = parseSignedPriceBody(await paid.json(), symbol);
  return {
    price,
    settlement: parseSettlement(paid),
    amountAtomic: BigInt(approved.amount),
    payTo: approved.payTo,
  };
}

/** Convenience wrapper used by the CLI: one wallet, repeatable purchases. */
export function createSignedPriceBuyer(privateKey: `0x${string}`, maxAmountAtomic: bigint) {
  const approved: { current: PaymentRequirements | null } = { current: null };
  const createPayload = createProductionPayloadCreator(privateKey, approved);
  return {
    buy: (symbol: OracleSymbol) => buySignedPrice({ maxAmountAtomic, createPayload }, symbol),
    address: privateKeyToAccount(privateKey).address,
  };
}
