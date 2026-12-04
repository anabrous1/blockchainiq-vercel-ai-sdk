import "dotenv/config";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { generateText, isStepCount, type ModelMessage } from "ai";
import { BRIEF_PRICE_ATOMIC, ORACLE_PRICE_ATOMIC, loadConfig } from "./config.js";
import { GuardError, PaymentError } from "./errors.js";
import { CostLedger } from "./ledger.js";
import { createMarketBriefTool } from "./tools/market-brief.js";
import { createSignedPriceTool } from "./tools/signed-price.js";
import { createBriefBuyer, createSignedPriceBuyer, inspectBriefChallenge } from "./x402/pay.js";

/**
 * Demo CLI: a market assistant whose facts come from a brief it buys, per
 * question, through the guarded x402 flow.
 *
 *   npm start -- --dry-run            verify the live 402 challenge, sign nothing
 *   npm start -- --once "question"    one question, one answer, full receipts
 *   npm start                         interactive chat
 *
 * After every answer the program (not the model) prints the session cost
 * ledger with settlement links, so spend is always accounted for outside
 * the model's narration.
 */

const SYSTEM_PROMPT = [
  "You are a market assistant with one special ability: before answering questions about current",
  "crypto market conditions, you buy a fresh market brief with the get_market_brief tool. The brief",
  "costs $0.01 per call, paid in USDC on Base through x402, so call the tool at most once per user",
  "question, and only when the question actually needs current market data.",
  "You also have get_signed_price ($0.03 per call): a BlockchainIQ Signed Oracle report for cbBTC",
  "or WETH that a smart contract can verify on Base. Call it when the user needs a verifiable,",
  "contract-grade price, and relay its priceUsd, observedAt/expiresAt window and signer exactly.",
  "",
  "Rules:",
  "- Ground every market claim in the brief you received: cite the actual prices, 24h/7d/30d moves,",
  "  upcoming events and risk flags. Never invent or round away figures.",
  "- Use the digest: comment on momentum alignment, breadth, and how soon the next important event",
  "  lands when that is relevant to the question.",
  "- If the tool reports a payment problem, relay it plainly instead of guessing market facts.",
  "- The brief is market data and analysis from Blockchain IQ, not investment advice; do not turn",
  "  it into buy/sell recommendations.",
].join("\n");

function parseArgs(argv: string[]): { once: string | null; dryRun: boolean } {
  const dryRun = argv.includes("--dry-run");
  const idx = argv.indexOf("--once");
  const once = idx >= 0 ? (argv[idx + 1] ?? null) : null;
  return { once, dryRun };
}

async function runDryRun(maxAmountAtomic: bigint): Promise<void> {
  console.log("Probing the live brief challenge (no wallet, no signature)…");
  const { requirements, catalogPrice } = await inspectBriefChallenge({ maxAmountAtomic });
  console.log("Payment guard: PASS. The live challenge matches every pinned expectation:");
  console.log(`  resource   ${"https://www.blockchainiq.co/api/x402/v1/brief"}`);
  console.log(`  catalog    ${catalogPrice} per call`);
  console.log(`  network    ${requirements.network}`);
  console.log(`  asset      ${requirements.asset} (USDC on Base)`);
  console.log(`  amount     ${requirements.amount} atomic USDC ($${(Number(requirements.amount) / 1e6).toFixed(2)})`);
  console.log(`  payTo      ${requirements.payTo}`);
  console.log(`  timeout    ${requirements.maxTimeoutSeconds}s max validity`);
  console.log("Nothing was signed and nothing was spent. Run without --dry-run to chat.");
}

async function main(): Promise<void> {
  const { once, dryRun } = parseArgs(process.argv.slice(2));

  if (dryRun) {
    const cap = process.env.MAX_PAYMENT_ATOMIC
      ? BigInt(process.env.MAX_PAYMENT_ATOMIC)
      : BRIEF_PRICE_ATOMIC;
    await runDryRun(cap);
    return;
  }

  const config = loadConfig();
  const buyer = createBriefBuyer(config.privateKey, config.maxPaymentAtomic);
  // A user-set MAX_PAYMENT_ATOMIC is a hard cap on every tool. When it is
  // not set, each buyer defaults to its own catalog price — the brief buyer
  // above got the $0.01 default from loadConfig, so the oracle buyer gets
  // its $0.03 here. Either way the guard anchors every challenge to the
  // live catalog price exactly; the cap can only ever refuse, never raise.
  const priceCap = process.env.MAX_PAYMENT_ATOMIC?.trim()
    ? config.maxPaymentAtomic
    : ORACLE_PRICE_ATOMIC;
  const priceBuyer = createSignedPriceBuyer(config.privateKey, priceCap);
  const ledger = new CostLedger();
  const provider = createOpenAICompatible({
    name: "llm",
    baseURL: config.llmBaseUrl,
    apiKey: config.llmApiKey,
  });
  const model = provider.chatModel(config.llmModel);
  const tools = {
    get_market_brief: createMarketBriefTool({ buy: buyer.buy, ledger }),
    get_signed_price: createSignedPriceTool({ buy: priceBuyer.buy, ledger }),
  };

  console.log(
    `Payer wallet: ${buyer.address} (Base) — briefs cost $0.01 USDC, signed oracle prices $0.03.`,
  );
  console.log(`Model: ${config.llmModel} via ${config.llmBaseUrl}`);

  const messages: ModelMessage[] = [];
  const ask = async (question: string): Promise<void> => {
    messages.push({ role: "user", content: question });
    const result = await generateText({
      model,
      system: SYSTEM_PROMPT,
      messages,
      tools,
      stopWhen: isStepCount(5),
    });
    messages.push(...result.response.messages);
    console.log(`\nAssistant: ${result.text}\n`);
    console.log(ledger.receipts());
  };

  if (once) {
    await ask(once);
    return;
  }

  const rl = createInterface({ input: stdin, output: stdout });
  console.log('Interactive chat. Ask about the market (e.g. "How is the market looking?"), or type "exit".');
  for (;;) {
    const line = (await rl.question("\nYou: ")).trim();
    if (!line || line.toLowerCase() === "exit") break;
    try {
      await ask(line);
    } catch (error) {
      // A failed turn must not poison the history with a dangling user turn.
      messages.pop();
      throw error;
    }
  }
  rl.close();
  console.log(`\nFinal ${ledger.summary().toLowerCase()}`);
}

main().catch((error: unknown) => {
  if (error instanceof GuardError) {
    console.error(`\nPayment refused by the guard: ${error.message}`);
  } else if (error instanceof PaymentError) {
    console.error(`\nPayment failed: ${error.message}`);
  } else {
    console.error(`\nError: ${error instanceof Error ? error.message : String(error)}`);
  }
  process.exitCode = 1;
});
