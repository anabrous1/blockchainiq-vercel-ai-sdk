import { tool } from "ai";
import { z } from "zod";
import { digestBrief, type BriefDigest } from "../digest.js";
import { CostLedger } from "../ledger.js";
import { BRIEF_URL } from "../config.js";
import type { BriefPurchase, MarketBrief } from "../x402/types.js";

/**
 * The Vercel AI SDK tool at the heart of this integration: `get_market_brief`.
 *
 * When the model needs current market facts, it calls this tool. The tool
 * buys the BlockchainIQ market brief through the guarded x402 payment flow
 * ($0.01 USDC on Base), records the spend in the session ledger, and returns
 * both the brief and a computed digest (momentum reads, breadth, next event)
 * so the model's answer is built on the data it just paid for — and the user
 * can see the receipt.
 */

export interface MarketBriefToolResult {
  brief: MarketBrief;
  digest: BriefDigest;
  payment: {
    amountUsd: string;
    amountAtomic: string;
    payTo: string;
    settlementTx: string | null;
    basescan: string | null;
  };
}

export function createMarketBriefTool(deps: {
  buy: () => Promise<BriefPurchase>;
  ledger: CostLedger;
  now?: () => Date;
}) {
  return tool({
    description:
      "Buy and return the current BlockchainIQ market brief ($0.01 USDC, paid via x402 on Base): " +
      "BTC, ETH, SOL and XRP prices with 24h/7d/30d moves and market-cap rank, scheduled market " +
      "events in the next 48 hours, and risk flags — plus a computed digest (per-coin momentum, " +
      "market breadth, next event timing). Call this before answering any question about current " +
      "crypto market conditions, prices, or near-term event risk. Each call costs real money " +
      "($0.01), so call it at most once per user question.",
    inputSchema: z.object({
      focus: z
        .string()
        .optional()
        .describe("Optional: what the user is asking about (e.g. 'ETH momentum', 'event risk today')."),
    }),
    execute: async (): Promise<MarketBriefToolResult> => {
      const purchase = await deps.buy();
      deps.ledger.record({
        at: (deps.now ?? (() => new Date()))(),
        resource: BRIEF_URL,
        amountAtomic: purchase.amountAtomic,
        payTo: purchase.payTo,
        settlementTx: purchase.settlement?.transaction ?? null,
      });
      const tx = purchase.settlement?.transaction ?? null;
      return {
        brief: purchase.brief,
        digest: digestBrief(purchase.brief, (deps.now ?? (() => new Date()))()),
        payment: {
          amountUsd: (Number(purchase.amountAtomic) / 1_000_000).toFixed(2),
          amountAtomic: purchase.amountAtomic.toString(),
          payTo: purchase.payTo,
          settlementTx: tx,
          basescan: tx ? `https://basescan.org/tx/${tx}` : null,
        },
      };
    },
  });
}
