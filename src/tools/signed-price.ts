import { tool } from "ai";
import { z } from "zod";
import { CostLedger } from "../ledger.js";
import { ORACLE_SYMBOLS, oraclePriceUrl, type OracleSymbol } from "../config.js";
import type { SignedPrice, SignedPricePurchase } from "../x402/types.js";

/**
 * The second Vercel AI SDK tool in this integration: `get_signed_price`.
 *
 * When the model needs a price a smart contract can rely on, it calls this
 * tool. The tool buys one BIQ Signed Oracle price report through the same
 * guarded x402 payment flow as the brief ($0.03 USDC on Base), records the
 * spend in the session ledger, and returns the signed payload exactly as
 * the API sent it — `report` + `signature` (+ post-quantum co-signatures)
 * — together with the payment receipt. Verification belongs on-chain:
 * `BIQVerifier.verify(report, signature)` at the report's `verifier`
 * address (see ORACLE_VERIFIER_BASE in config.ts). This tool adds nothing
 * to the payload and interprets nothing about the signature.
 */

export interface SignedPriceToolResult {
  /** The signed price payload, exactly as the upstream API returned it. */
  price: SignedPrice;
  payment: {
    amountUsd: string;
    amountAtomic: string;
    payTo: string;
    settlementTx: string | null;
    basescan: string | null;
  };
}

export function createSignedPriceTool(deps: {
  buy: (symbol: OracleSymbol) => Promise<SignedPricePurchase>;
  ledger: CostLedger;
  now?: () => Date;
}) {
  return tool({
    description:
      "Buy and return one BlockchainIQ Signed Oracle price report ($0.03 USDC, paid via x402 on " +
      "Base) for cbBTC or WETH: a price report signed by BlockchainIQ (EIP-712, with post-quantum " +
      "co-signatures) that a smart contract can verify on Base against the BIQVerifier contract. " +
      "The signed payload is returned exactly as issued — feed, priceUsd, the report fields " +
      "(value scaled by 10^decimals, observedAt, expiresAt), signer, verifier and signature. " +
      "Call this when the user needs a verifiable, contract-grade price rather than market color. " +
      "Each call costs real money ($0.03), so call it at most once per user question.",
    inputSchema: z.object({
      symbol: z
        .enum(ORACLE_SYMBOLS)
        .describe("The Base token to price: cbBTC or WETH."),
    }),
    execute: async ({ symbol }): Promise<SignedPriceToolResult> => {
      const purchase = await deps.buy(symbol);
      deps.ledger.record({
        at: (deps.now ?? (() => new Date()))(),
        resource: oraclePriceUrl(symbol),
        amountAtomic: purchase.amountAtomic,
        payTo: purchase.payTo,
        settlementTx: purchase.settlement?.transaction ?? null,
      });
      const tx = purchase.settlement?.transaction ?? null;
      return {
        price: purchase.price,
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
