import {
  BASE_NETWORK,
  EXPECTED_PAYTO,
  MAX_TIMEOUT_SECONDS,
  USDC_BASE,
  USDC_EIP712_NAME,
  USDC_EIP712_VERSION,
} from "../config.js";
import { GuardError } from "../errors.js";
import type { Catalog, PaymentRequired, PaymentRequirements } from "./types.js";

/**
 * The payment guard. Nothing gets signed until every check here passes.
 *
 * The pattern follows the guard the round-1 x402 bounty winners shared
 * (documented by BlockchainIQ on /agents): verify the 402 challenge before
 * signing — exact resource, Base network, the real USDC contract, amount at
 * or under the quote, the catalog's own recipient, a short validity window,
 * no redirects (enforced by the caller), one authorization only, and never
 * an automatic paid retry.
 *
 * Two layers:
 *  1. `verifyChallenge` — inspects the decoded PAYMENT-REQUIRED header plus
 *     the live catalog before a signer is even constructed.
 *  2. `verifyAuthorization` — re-inspects the exact EIP-712 payload at the
 *     moment of signing, so the signature can never drift from what layer 1
 *     approved (defense in depth against a challenge that changes between
 *     the probe and the signing call).
 */

const sameAddress = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** Parse a catalog dollar price like "$0.01" into USDC atomic units. */
export function priceToAtomic(price: string): bigint {
  const match = /^\$([0-9]+)(?:\.([0-9]{1,6}))?$/.exec(price.trim());
  if (!match) throw new GuardError(`Unparseable catalog price: ${JSON.stringify(price)}`);
  const dollars = BigInt(match[1]);
  const cents = BigInt((match[2] ?? "").padEnd(6, "0") || "0");
  return dollars * 1_000_000n + cents;
}

/**
 * Find the catalog entry for a concrete resource path. Catalog paths may be
 * templates with `{param}` segments — the signed oracle is listed as
 * `/api/x402/v1/oracle/price/{symbol}` — so an exact match wins first, and a
 * template matches when the segment count and every literal segment agree
 * and each `{param}` lines up with one concrete segment. This is the only
 * generalization the oracle needed: the resource URL and the amount cap
 * were already parameters of `verifyChallenge`.
 */
export function findCatalogEntry(catalog: Catalog, path: string, method = "GET") {
  const entries = catalog.data ?? [];
  const exact = entries.find((d) => d.path === path && d.method === method);
  if (exact) return exact;
  const segments = path.split("/");
  return entries.find((d) => {
    if (d.method !== method) return false;
    const template = d.path.split("/");
    return (
      template.length === segments.length &&
      template.every((seg, i) => (seg.startsWith("{") && seg.endsWith("}")) || seg === segments[i])
    );
  });
}

export interface VerifyChallengeInput {
  paymentRequired: PaymentRequired;
  /** The exact URL we asked for. The challenge must name this resource. */
  resourceUrl: string;
  /** Freshly fetched catalog — the recipient is taken from here, not from the challenge alone. */
  catalog: Catalog;
  /** Per-call ceiling in atomic USDC. */
  maxAmountAtomic: bigint;
}

export function verifyChallenge(input: VerifyChallengeInput): PaymentRequirements {
  const { paymentRequired, resourceUrl, catalog, maxAmountAtomic } = input;

  if (paymentRequired.x402Version !== 2) {
    throw new GuardError(`Unsupported x402Version ${paymentRequired.x402Version}; expected 2.`);
  }

  // Exact resource: the challenge must be for the URL we actually requested,
  // not for some other (possibly more expensive) resource.
  if (paymentRequired.resource?.url !== resourceUrl) {
    throw new GuardError(
      `Challenge resource mismatch: asked for ${resourceUrl}, challenge names ` +
        `${paymentRequired.resource?.url ?? "<none>"}. Refusing to pay.`,
    );
  }

  // The recipient is anchored to the live catalog, and the catalog itself is
  // anchored to the payTo verified when this integration was built. If the
  // catalog's Base rail ever points somewhere new, we stop for a human
  // instead of following it silently.
  const rail = catalog.paymentRails?.find((r) => r.network === BASE_NETWORK);
  if (!rail) throw new GuardError(`Catalog lists no payment rail for ${BASE_NETWORK}.`);
  if (!sameAddress(rail.payTo, EXPECTED_PAYTO)) {
    throw new GuardError(
      `Catalog Base payTo changed: expected ${EXPECTED_PAYTO}, catalog now says ${rail.payTo}. ` +
        `Refusing to pay until a human re-verifies the recipient.`,
    );
  }

  // The catalog's own listed price for this resource must fit the cap too —
  // a challenge that agrees with a suddenly inflated catalog price still stops.
  const path = new URL(resourceUrl).pathname;
  const listed = findCatalogEntry(catalog, path);
  if (!listed) throw new GuardError(`Resource ${path} is not listed in the catalog.`);
  const listedAtomic = priceToAtomic(listed.price);
  if (listedAtomic > maxAmountAtomic) {
    throw new GuardError(
      `Catalog price for ${path} is ${listed.price}, above the cap of ${maxAmountAtomic} atomic USDC.`,
    );
  }

  const accept = paymentRequired.accepts?.find((a) => a.network === BASE_NETWORK);
  if (!accept) throw new GuardError(`Challenge offers no ${BASE_NETWORK} payment option.`);

  if (accept.scheme !== "exact") {
    throw new GuardError(`Unsupported payment scheme ${JSON.stringify(accept.scheme)}; expected "exact".`);
  }
  if (!sameAddress(accept.asset, USDC_BASE)) {
    throw new GuardError(
      `Challenge asset is ${accept.asset}; expected the official USDC contract ${USDC_BASE} on Base.`,
    );
  }
  if (!sameAddress(accept.payTo, rail.payTo)) {
    throw new GuardError(
      `Challenge payTo ${accept.payTo} does not match the catalog recipient ${rail.payTo}. Refusing to pay.`,
    );
  }
  if (!/^[0-9]+$/.test(accept.amount)) {
    throw new GuardError(`Challenge amount ${JSON.stringify(accept.amount)} is not an atomic integer.`);
  }
  const amount = BigInt(accept.amount);
  if (amount <= 0n) throw new GuardError("Challenge amount is zero or negative.");
  if (amount > maxAmountAtomic) {
    throw new GuardError(
      `Challenge asks for ${amount} atomic USDC, above the cap of ${maxAmountAtomic}. Refusing to pay.`,
    );
  }
  if (amount !== listedAtomic) {
    throw new GuardError(
      `Challenge amount ${amount} does not match the catalog price ${listedAtomic} for ${path}.`,
    );
  }
  if (
    !Number.isInteger(accept.maxTimeoutSeconds) ||
    accept.maxTimeoutSeconds < 1 ||
    accept.maxTimeoutSeconds > MAX_TIMEOUT_SECONDS
  ) {
    throw new GuardError(
      `Challenge maxTimeoutSeconds ${accept.maxTimeoutSeconds} is outside 1..${MAX_TIMEOUT_SECONDS}.`,
    );
  }

  // The EIP-712 domain the facilitator will use is the token's name/version.
  // If these ever differ from the real USDC domain, the signature would be
  // made out to a different contract context — refuse.
  const extra = (accept.extra ?? {}) as { name?: unknown; version?: unknown };
  if (extra.name !== USDC_EIP712_NAME || extra.version !== USDC_EIP712_VERSION) {
    throw new GuardError(
      `Challenge EIP-712 domain (${String(extra.name)} / ${String(extra.version)}) does not match ` +
        `USDC's (${USDC_EIP712_NAME} / ${USDC_EIP712_VERSION}).`,
    );
  }

  return accept;
}

export interface AuthorizationToVerify {
  from: string;
  to: string;
  value: string;
  validAfter: string;
  validBefore: string;
  nonce: string;
}

export interface VerifyAuthorizationInput {
  authorization: AuthorizationToVerify;
  /** The requirements layer 1 approved. */
  expected: PaymentRequirements;
  /** Chain id of the EIP-712 domain being signed. */
  domainChainId: number;
  /** Verifying contract of the EIP-712 domain being signed. */
  domainContract: string;
  /** Current time, seconds since epoch (injected for tests). */
  nowSeconds: number;
}

/**
 * Layer 2: check the exact typed-data payload at signing time. Any drift
 * from the approved requirements — recipient, amount, domain, or an
 * unexpectedly long validity window — aborts the signature.
 */
export function verifyAuthorization(input: VerifyAuthorizationInput): void {
  const { authorization, expected, domainChainId, domainContract, nowSeconds } = input;

  if (domainChainId !== 8453) {
    throw new GuardError(`Signing domain chainId is ${domainChainId}; expected 8453 (Base).`);
  }
  if (!sameAddress(domainContract, USDC_BASE)) {
    throw new GuardError(`Signing domain contract is ${domainContract}; expected USDC ${USDC_BASE}.`);
  }
  if (!sameAddress(authorization.to, expected.payTo)) {
    throw new GuardError(
      `Authorization recipient ${authorization.to} differs from approved payTo ${expected.payTo}. Not signing.`,
    );
  }
  if (!/^[0-9]+$/.test(authorization.value) || BigInt(authorization.value) !== BigInt(expected.amount)) {
    throw new GuardError(
      `Authorization value ${authorization.value} differs from approved amount ${expected.amount}. Not signing.`,
    );
  }
  const validBefore = Number(authorization.validBefore);
  const validAfter = Number(authorization.validAfter);
  if (!Number.isFinite(validBefore) || validBefore - nowSeconds > expected.maxTimeoutSeconds + 5) {
    throw new GuardError(
      `Authorization stays valid until ${authorization.validBefore}, beyond the approved window. Not signing.`,
    );
  }
  if (!Number.isFinite(validAfter) || validAfter > nowSeconds + 60) {
    throw new GuardError(`Authorization validAfter ${authorization.validAfter} is in the future. Not signing.`);
  }
}
