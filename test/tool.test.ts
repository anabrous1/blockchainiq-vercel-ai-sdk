import { describe, expect, it } from "vitest";
import { CostLedger } from "../src/ledger.js";
import {
  createMarketBriefTool,
  type MarketBriefToolResult,
} from "../src/tools/market-brief.js";
import type { BriefPurchase } from "../src/x402/types.js";
import { sampleBrief } from "./fixtures.js";

describe("get_market_brief tool (stubbed purchase)", () => {
  it("returns brief + digest + payment receipt and records the spend in the ledger", async () => {
    const ledger = new CostLedger();
    const purchase: BriefPurchase = {
      brief: sampleBrief,
      settlement: {
        success: true,
        transaction: "0x" + "cd".repeat(32),
        network: "eip155:8453",
        payer: "0x1111111111111111111111111111111111111111",
      },
      amountAtomic: 10_000n,
      payTo: "0x617dA9383fbA67e86137BC4924b8b7E400fB7C9e",
    };
    const briefTool = createMarketBriefTool({
      buy: async () => purchase,
      ledger,
      now: () => new Date("2026-11-28T02:00:00.000Z"),
    });

    const execute = briefTool.execute;
    if (!execute) throw new Error("tool has no execute function");
    const result = (await execute(
      { focus: "market overview" },
      { toolCallId: "test-call", messages: [], abortSignal: undefined } as never,
    )) as MarketBriefToolResult;

    expect(result.brief.coins).toHaveLength(4);
    expect(result.digest.biggestMover24h).toBe("SOL");
    expect(result.payment.amountUsd).toBe("0.01");
    expect(result.payment.basescan).toBe(`https://basescan.org/tx/${"0x" + "cd".repeat(32)}`);
    expect(ledger.count).toBe(1);
    expect(ledger.totalAtomic).toBe(10_000n);
    expect(ledger.summary()).toContain("$0.01");
    expect(ledger.receipts()).toContain("basescan.org");
  });
});
