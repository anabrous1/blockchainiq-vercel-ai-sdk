import { describe, expect, it, vi } from "vitest";
import { encodePaymentResponseHeader } from "@x402/core/http";
import type { PaymentPayload } from "@x402/core/types";
import { BRIEF_URL, CATALOG_URL, oraclePriceUrl } from "../src/config.js";
import { GuardError, NetworkError, PaymentError } from "../src/errors.js";
import {
  buyBrief,
  buySignedPrice,
  inspectBriefChallenge,
  inspectSignedPriceChallenge,
  type FetchFn,
} from "../src/x402/pay.js";
import type { PaymentRequired } from "../src/x402/types.js";
import {
  briefResponseBody,
  signedPriceResponseBody,
  validCatalog,
  validChallenge,
  validOracleCatalog,
  validOracleChallenge,
} from "./fixtures.js";

/**
 * Every fetch and every payload creation in this suite is a mock.
 * No test in this repository can spend money: the production payload
 * creator is never imported here, and the mock signer does not exist.
 */

const challengeHeader = (challenge: PaymentRequired) =>
  Buffer.from(JSON.stringify(challenge), "utf8").toString("base64");

const settlementHeader = encodePaymentResponseHeader({
  success: true,
  transaction: "0x" + "cd".repeat(32),
  network: "eip155:8453",
  payer: "0x1111111111111111111111111111111111111111",
});

interface MockOptions {
  challenge?: PaymentRequired;
  paidStatus?: number;
  probeStatus?: number;
  catalogStatus?: number;
}

function mockFetch(options: MockOptions = {}): { fetchFn: FetchFn; calls: string[] } {
  const calls: string[] = [];
  const fetchFn = (async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    const isPaid = Boolean((init?.headers as Record<string, string> | undefined)?.["PAYMENT-SIGNATURE"]);
    calls.push(`${url}${isPaid ? " (paid)" : ""}`);
    if (url === CATALOG_URL) {
      if (options.catalogStatus) return new Response("nope", { status: options.catalogStatus });
      return Response.json(validCatalog);
    }
    if (url === BRIEF_URL) {
      if (isPaid) {
        const status = options.paidStatus ?? 200;
        if (status !== 200) return new Response(" facilitator error ", { status });
        return new Response(JSON.stringify(briefResponseBody), {
          status: 200,
          headers: { "content-type": "application/json", "PAYMENT-RESPONSE": settlementHeader },
        });
      }
      const status = options.probeStatus ?? 402;
      if (status === 200) return Response.json(briefResponseBody);
      return new Response(JSON.stringify({ error: "Payment required" }), {
        status,
        headers: { "PAYMENT-REQUIRED": challengeHeader(options.challenge ?? validChallenge) },
      });
    }
    throw new Error(`Unexpected URL in mock fetch: ${url}`);
  }) as unknown as FetchFn;
  return { fetchFn, calls };
}

function mockCreatePayload() {
  return vi.fn(
    async (_required: PaymentRequired, approved: { amount: string }): Promise<PaymentPayload> => ({
      x402Version: 2,
      accepted: approved as never,
      payload: { signature: "0x" + "ef".repeat(65), authorization: { value: approved.amount } },
    }),
  );
}

describe("buyBrief (mocked end to end)", () => {
  it("buys the brief: guard passes, exactly one payload is created, settlement is returned", async () => {
    const { fetchFn, calls } = mockFetch();
    const createPayload = mockCreatePayload();
    const purchase = await buyBrief({ fetchFn, maxAmountAtomic: 10_000n, createPayload });

    expect(purchase.brief.coins).toHaveLength(4);
    expect(purchase.brief.coins[0].symbol).toBe("btc");
    expect(purchase.amountAtomic).toBe(10_000n);
    expect(purchase.settlement?.transaction).toBe("0x" + "cd".repeat(32));
    expect(createPayload).toHaveBeenCalledTimes(1);
    // catalog + unpaid probe + one paid request — and nothing else.
    expect(calls).toEqual([CATALOG_URL, BRIEF_URL, `${BRIEF_URL} (paid)`]);
  });

  it("stops at the guard and never creates a payload when the challenge is inflated", async () => {
    const inflated = JSON.parse(JSON.stringify(validChallenge)) as PaymentRequired;
    inflated.accepts[0].amount = "20000";
    const { fetchFn } = mockFetch({ challenge: inflated });
    const createPayload = mockCreatePayload();
    await expect(buyBrief({ fetchFn, maxAmountAtomic: 10_000n, createPayload })).rejects.toBeInstanceOf(
      GuardError,
    );
    expect(createPayload).not.toHaveBeenCalled();
  });

  it("never signs a second time when the paid request fails after signing", async () => {
    const { fetchFn } = mockFetch({ paidStatus: 500 });
    const createPayload = mockCreatePayload();
    const error = await buyBrief({ fetchFn, maxAmountAtomic: 10_000n, createPayload }).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(PaymentError);
    expect((error as PaymentError).authorizationSent).toBe(true);
    expect(createPayload).toHaveBeenCalledTimes(1);
  });

  it("refuses to treat a free 200 answer as a paid call", async () => {
    const { fetchFn } = mockFetch({ probeStatus: 200 });
    const createPayload = mockCreatePayload();
    await expect(buyBrief({ fetchFn, maxAmountAtomic: 10_000n, createPayload })).rejects.toBeInstanceOf(
      PaymentError,
    );
    expect(createPayload).not.toHaveBeenCalled();
  });

  it("surfaces catalog failures as network errors before any payment step", async () => {
    const { fetchFn } = mockFetch({ catalogStatus: 503 });
    const createPayload = mockCreatePayload();
    await expect(buyBrief({ fetchFn, maxAmountAtomic: 10_000n, createPayload })).rejects.toBeInstanceOf(
      NetworkError,
    );
    expect(createPayload).not.toHaveBeenCalled();
  });

  it("refuses to follow redirects", async () => {
    const fetchFn = (async (input: unknown) => {
      void input;
      return new Response(null, { status: 302, headers: { location: "https://example.com/" } });
    }) as unknown as FetchFn;
    await expect(
      buyBrief({ fetchFn, maxAmountAtomic: 10_000n, createPayload: mockCreatePayload() }),
    ).rejects.toBeInstanceOf(NetworkError);
  });
});

describe("inspectBriefChallenge (dry run)", () => {
  it("verifies the live-shaped challenge and reports the approved terms", async () => {
    const { fetchFn } = mockFetch();
    const { requirements, catalogPrice } = await inspectBriefChallenge({
      fetchFn,
      maxAmountAtomic: 10_000n,
    });
    expect(catalogPrice).toBe("$0.01");
    expect(requirements.amount).toBe("10000");
    expect(requirements.network).toBe("eip155:8453");
  });
});

const ORACLE_URL = oraclePriceUrl("cbBTC");

interface OracleMockOptions {
  challenge?: PaymentRequired;
  paidStatus?: number;
  probeStatus?: number;
}

function mockOracleFetch(options: OracleMockOptions = {}): { fetchFn: FetchFn; calls: string[] } {
  const calls: string[] = [];
  const fetchFn = (async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    const isPaid = Boolean((init?.headers as Record<string, string> | undefined)?.["PAYMENT-SIGNATURE"]);
    calls.push(`${url}${isPaid ? " (paid)" : ""}`);
    if (url === CATALOG_URL) return Response.json(validOracleCatalog);
    if (url === ORACLE_URL) {
      if (isPaid) {
        const status = options.paidStatus ?? 200;
        if (status !== 200) return new Response(" facilitator error ", { status });
        return new Response(JSON.stringify(signedPriceResponseBody), {
          status: 200,
          headers: { "content-type": "application/json", "PAYMENT-RESPONSE": settlementHeader },
        });
      }
      const status = options.probeStatus ?? 402;
      if (status === 200) return Response.json(signedPriceResponseBody);
      return new Response(JSON.stringify({ error: "Payment required" }), {
        status,
        headers: { "PAYMENT-REQUIRED": challengeHeader(options.challenge ?? validOracleChallenge) },
      });
    }
    throw new Error(`Unexpected URL in mock fetch: ${url}`);
  }) as unknown as FetchFn;
  return { fetchFn, calls };
}

describe("buySignedPrice (mocked end to end)", () => {
  it("buys the signed price: guard passes, exactly one payload is created, payload returned as sent", async () => {
    const { fetchFn, calls } = mockOracleFetch();
    const createPayload = mockCreatePayload();
    const purchase = await buySignedPrice({ fetchFn, maxAmountAtomic: 30_000n, createPayload }, "cbBTC");

    expect(purchase.price.symbol).toBe("cbBTC");
    expect(purchase.price.priceUsd).toBe("61970.908395");
    expect(purchase.price.report.value).toBe("6197090839500");
    expect(purchase.price.signature).toBe("0x" + "ab".repeat(65));
    expect(purchase.amountAtomic).toBe(30_000n);
    expect(purchase.settlement?.transaction).toBe("0x" + "cd".repeat(32));
    expect(createPayload).toHaveBeenCalledTimes(1);
    expect(calls).toEqual([CATALOG_URL, ORACLE_URL, `${ORACLE_URL} (paid)`]);
  });

  it("stops at the guard and never creates a payload when the oracle challenge is inflated", async () => {
    const inflated = JSON.parse(JSON.stringify(validOracleChallenge)) as PaymentRequired;
    inflated.accepts[0].amount = "30001";
    const { fetchFn } = mockOracleFetch({ challenge: inflated });
    const createPayload = mockCreatePayload();
    await expect(
      buySignedPrice({ fetchFn, maxAmountAtomic: 30_000n, createPayload }, "cbBTC"),
    ).rejects.toBeInstanceOf(GuardError);
    expect(createPayload).not.toHaveBeenCalled();
  });

  it("never signs a second time when the paid oracle request fails after signing", async () => {
    const { fetchFn } = mockOracleFetch({ paidStatus: 500 });
    const createPayload = mockCreatePayload();
    const error = await buySignedPrice(
      { fetchFn, maxAmountAtomic: 30_000n, createPayload },
      "cbBTC",
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(PaymentError);
    expect((error as PaymentError).authorizationSent).toBe(true);
    expect(createPayload).toHaveBeenCalledTimes(1);
  });

  it("refuses to treat a free 200 answer as a paid call", async () => {
    const { fetchFn } = mockOracleFetch({ probeStatus: 200 });
    const createPayload = mockCreatePayload();
    await expect(
      buySignedPrice({ fetchFn, maxAmountAtomic: 30_000n, createPayload }, "cbBTC"),
    ).rejects.toBeInstanceOf(PaymentError);
    expect(createPayload).not.toHaveBeenCalled();
  });
});

describe("inspectSignedPriceChallenge (dry run)", () => {
  it("verifies the live-shaped oracle challenge and reports the approved terms", async () => {
    const { fetchFn } = mockOracleFetch();
    const { requirements, catalogPrice } = await inspectSignedPriceChallenge(
      { fetchFn, maxAmountAtomic: 30_000n },
      "cbBTC",
    );
    expect(catalogPrice).toBe("$0.03");
    expect(requirements.amount).toBe("30000");
    expect(requirements.network).toBe("eip155:8453");
  });
});
