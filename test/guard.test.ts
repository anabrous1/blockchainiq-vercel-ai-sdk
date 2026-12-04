import { describe, expect, it } from "vitest";
import { BRIEF_URL, EXPECTED_PAYTO, USDC_BASE, oraclePriceUrl } from "../src/config.js";
import { GuardError } from "../src/errors.js";
import {
  priceToAtomic,
  verifyAuthorization,
  verifyChallenge,
  type AuthorizationToVerify,
} from "../src/x402/guard.js";
import type { PaymentRequired } from "../src/x402/types.js";
import { validCatalog, validChallenge, validOracleCatalog, validOracleChallenge } from "./fixtures.js";

const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

function verify(challenge: PaymentRequired, catalog = validCatalog, cap = 10_000n) {
  return verifyChallenge({ paymentRequired: challenge, resourceUrl: BRIEF_URL, catalog, maxAmountAtomic: cap });
}

describe("priceToAtomic", () => {
  it("parses catalog dollar prices into USDC atomic units", () => {
    expect(priceToAtomic("$0.01")).toBe(10_000n);
    expect(priceToAtomic("$0.05")).toBe(50_000n);
    expect(priceToAtomic("$2.00")).toBe(2_000_000n);
    expect(priceToAtomic("$15.00")).toBe(15_000_000n);
    expect(priceToAtomic("$0.25")).toBe(250_000n);
  });
  it("rejects unparseable prices", () => {
    expect(() => priceToAtomic("free")).toThrow(GuardError);
    expect(() => priceToAtomic("0.01")).toThrow(GuardError);
  });
});

describe("verifyChallenge", () => {
  it("approves the live-shaped challenge and selects the Base option", () => {
    const approved = verify(validChallenge);
    expect(approved.network).toBe("eip155:8453");
    expect(approved.amount).toBe("10000");
    expect(approved.payTo).toBe(EXPECTED_PAYTO);
    expect(approved.asset).toBe(USDC_BASE);
  });

  it("refuses a wrong x402 version", () => {
    const c = clone(validChallenge);
    c.x402Version = 1;
    expect(() => verify(c)).toThrow(/x402Version/);
  });

  it("refuses when the challenge names a different resource", () => {
    const c = clone(validChallenge);
    c.resource.url = "https://www.blockchainiq.co/api/x402/v1/event-risk";
    expect(() => verify(c)).toThrow(/resource mismatch/i);
  });

  it("refuses when the catalog's Base recipient has moved", () => {
    const catalog = clone(validCatalog);
    catalog.paymentRails[0].payTo = "0x000000000000000000000000000000000000dEaD";
    expect(() => verify(validChallenge, catalog)).toThrow(/payTo changed/i);
  });

  it("refuses when the catalog price rose above the cap", () => {
    const catalog = clone(validCatalog);
    catalog.data[0].price = "$0.25";
    expect(() => verify(validChallenge, catalog)).toThrow(/above the cap/i);
  });

  it("refuses when no Base payment option is offered", () => {
    const c = clone(validChallenge);
    c.accepts = c.accepts.filter((a) => a.network !== "eip155:8453");
    expect(() => verify(c)).toThrow(/no eip155:8453 payment option/i);
  });

  it("refuses a non-exact scheme", () => {
    const c = clone(validChallenge);
    c.accepts[0].scheme = "upto";
    expect(() => verify(c)).toThrow(/scheme/i);
  });

  it("refuses a lookalike token contract instead of real USDC", () => {
    const c = clone(validChallenge);
    c.accepts[0].asset = "0x0000000000000000000000000000000000000001";
    expect(() => verify(c)).toThrow(/USDC contract/i);
  });

  it("refuses a challenge payTo that differs from the catalog recipient", () => {
    const c = clone(validChallenge);
    c.accepts[0].payTo = "0x000000000000000000000000000000000000dEaD";
    expect(() => verify(c)).toThrow(/does not match the catalog recipient/i);
  });

  it("refuses an amount above the cap", () => {
    const c = clone(validChallenge);
    c.accepts[0].amount = "10001";
    expect(() => verify(c)).toThrow(/above the cap/i);
  });

  it("refuses an amount that disagrees with the catalog price", () => {
    const c = clone(validChallenge);
    c.accepts[0].amount = "9000";
    expect(() => verify(c)).toThrow(/does not match the catalog price/i);
  });

  it("refuses an over-long or zero validity window", () => {
    const c = clone(validChallenge);
    c.accepts[0].maxTimeoutSeconds = 301;
    expect(() => verify(c)).toThrow(/maxTimeoutSeconds/);
    const c2 = clone(validChallenge);
    c2.accepts[0].maxTimeoutSeconds = 0;
    expect(() => verify(c2)).toThrow(/maxTimeoutSeconds/);
  });

  it("refuses a foreign EIP-712 token domain", () => {
    const c = clone(validChallenge);
    (c.accepts[0].extra as Record<string, unknown>).name = "USD Coin Clone";
    expect(() => verify(c)).toThrow(/EIP-712 domain/i);
  });
});

describe("verifyChallenge (signed oracle price)", () => {
  const ORACLE_URL = oraclePriceUrl("cbBTC");

  function verifyOracle(
    challenge: PaymentRequired,
    catalog = validOracleCatalog,
    cap = 30_000n,
    resourceUrl: string = ORACLE_URL,
  ) {
    return verifyChallenge({ paymentRequired: challenge, resourceUrl, catalog, maxAmountAtomic: cap });
  }

  it("approves the probed live-shaped challenge at exactly 30000", () => {
    const approved = verifyOracle(validOracleChallenge);
    expect(approved.network).toBe("eip155:8453");
    expect(approved.amount).toBe("30000");
    expect(approved.payTo).toBe(EXPECTED_PAYTO);
    expect(approved.asset).toBe(USDC_BASE);
  });

  it("approves the WETH resource through the same catalog template", () => {
    const c = clone(validOracleChallenge);
    c.resource.url = oraclePriceUrl("WETH");
    const approved = verifyOracle(c, validOracleCatalog, 30_000n, oraclePriceUrl("WETH"));
    expect(approved.amount).toBe("30000");
  });

  it("refuses an oracle amount of 30001, one atomic unit above the price", () => {
    const c = clone(validOracleChallenge);
    c.accepts[0].amount = "30001";
    expect(() => verifyOracle(c)).toThrow(/above the cap/i);
  });

  it("refuses an oracle amount that disagrees with the catalog price", () => {
    const c = clone(validOracleChallenge);
    c.accepts[0].amount = "29000";
    // Cap raised so only the catalog-price anchor can refuse this.
    expect(() => verifyOracle(c, validOracleCatalog, 40_000n)).toThrow(/does not match the catalog price/i);
  });

  it("refuses when the catalog price for the oracle rose above the cap", () => {
    const catalog = clone(validOracleCatalog);
    catalog.data[1].price = "$0.05";
    expect(() => verifyOracle(validOracleChallenge, catalog)).toThrow(/above the cap/i);
  });

  it("refuses a challenge that names the brief resource instead of the oracle", () => {
    const c = clone(validOracleChallenge);
    c.resource.url = BRIEF_URL;
    expect(() => verifyOracle(c)).toThrow(/resource mismatch/i);
  });

  it("refuses the oracle challenge when verifying for the brief resource", () => {
    expect(() =>
      verifyChallenge({
        paymentRequired: validOracleChallenge,
        resourceUrl: BRIEF_URL,
        catalog: validOracleCatalog,
        maxAmountAtomic: 30_000n,
      }),
    ).toThrow(/resource mismatch/i);
  });

  it("refuses an oracle challenge for the other symbol's URL", () => {
    expect(() => verifyOracle(validOracleChallenge, validOracleCatalog, 30_000n, oraclePriceUrl("WETH"))).toThrow(
      /resource mismatch/i,
    );
  });

  it("refuses an oracle challenge payTo that differs from the catalog recipient", () => {
    const c = clone(validOracleChallenge);
    c.accepts[0].payTo = "0x000000000000000000000000000000000000dEaD";
    expect(() => verifyOracle(c)).toThrow(/does not match the catalog recipient/i);
  });

  it("refuses when the oracle entry vanished from the catalog", () => {
    const catalog = clone(validOracleCatalog);
    catalog.data = catalog.data.filter((d) => d.id !== "oracle-price");
    expect(() => verifyOracle(validOracleChallenge, catalog)).toThrow(/not listed in the catalog/i);
  });
});

describe("verifyAuthorization (signing-time layer)", () => {
  const approved = verify(validChallenge);
  const now = 1_800_000_000;
  const good: {
    authorization: AuthorizationToVerify;
    expected: typeof approved;
    domainChainId: number;
    domainContract: string;
    nowSeconds: number;
  } = {
    authorization: {
      from: "0x1111111111111111111111111111111111111111",
      to: EXPECTED_PAYTO,
      value: "10000",
      validAfter: String(now - 10),
      validBefore: String(now + 300),
      nonce: "0x" + "ab".repeat(32),
    },
    expected: approved,
    domainChainId: 8453,
    domainContract: USDC_BASE,
    nowSeconds: now,
  };

  it("accepts an authorization that matches the approved requirements", () => {
    expect(() => verifyAuthorization(good)).not.toThrow();
  });

  it("refuses a different recipient", () => {
    const bad = clone(good);
    bad.authorization.to = "0x000000000000000000000000000000000000dEaD";
    expect(() => verifyAuthorization(bad)).toThrow(/recipient/i);
  });

  it("refuses a different amount", () => {
    const bad = clone(good);
    bad.authorization.value = "10001";
    expect(() => verifyAuthorization(bad)).toThrow(/value/i);
  });

  it("refuses the wrong chain or contract in the signing domain", () => {
    const badChain = clone(good);
    badChain.domainChainId = 1;
    expect(() => verifyAuthorization(badChain)).toThrow(/chainId/i);
    const badContract = clone(good);
    badContract.domainContract = "0x0000000000000000000000000000000000000001";
    expect(() => verifyAuthorization(badContract)).toThrow(/contract/i);
  });

  it("refuses an authorization that outlives the approved window", () => {
    const bad = clone(good);
    bad.authorization.validBefore = String(now + 3600);
    expect(() => verifyAuthorization(bad)).toThrow(/beyond the approved window/i);
  });
});
