import type { BriefCoin, BriefEvent, MarketBrief } from "./x402/types.js";

/**
 * The digest turns the raw brief into derived signals the model can reason
 * over. This is deliberate: the brief alone is four prices and a calendar.
 * The digest aligns the 24h / 7d / 30d moves into a momentum read per coin,
 * ranks the movers, and works out how soon the next market-moving event
 * lands — so the assistant's answer visibly changes with the data it bought,
 * instead of reciting it.
 */

export type Momentum = "aligned-up" | "aligned-down" | "rebounding" | "cooling" | "mixed";

export interface CoinDigest {
  symbol: string;
  price: number;
  marketCapRank: number;
  change24h: number;
  change7d: number;
  change30d: number;
  momentum: Momentum;
  /** One-line human read, e.g. "down on all three horizons". */
  read: string;
}

export interface BriefDigest {
  asOf: string;
  coins: CoinDigest[];
  /** Symbol with the largest absolute 24h move. */
  biggestMover24h: string | null;
  /** Count of coins up vs down over 24h. */
  breadth: { up: number; down: number; flat: number };
  nextEvent: (BriefEvent & { hoursAway: number | null }) | null;
  highImportanceEvents48h: number;
  flags: string[];
}

function classify(coin: BriefCoin): { momentum: Momentum; read: string } {
  const { change24h: d, change7d: w, change30d: m } = coin;
  if (d > 0 && w > 0 && m > 0) return { momentum: "aligned-up", read: "up on all three horizons" };
  if (d < 0 && w < 0 && m < 0) return { momentum: "aligned-down", read: "down on all three horizons" };
  if (d > 0 && (w < 0 || m < 0))
    return { momentum: "rebounding", read: "bouncing today against a weaker week/month" };
  if (d < 0 && (w > 0 || m > 0))
    return { momentum: "cooling", read: "slipping today after a stronger week/month" };
  return { momentum: "mixed", read: "no consistent direction across horizons" };
}

/** Events carry a date (YYYY-MM-DD) and an ET wall-clock time (or null). */
function hoursUntilEvent(event: BriefEvent, now: Date): number | null {
  if (!event.time) return null;
  // ET is UTC-5 (EST) or UTC-4 (EDT); the brief does not say which. Use the
  // event's own date to pick the offset the way US calendars observe it:
  // EDT from the second Sunday of March to the first Sunday of November.
  const [y, mo, da] = event.date.split("-").map(Number);
  const [hh, mm] = event.time.split(":").map(Number);
  if ([y, mo, da, hh, mm].some(Number.isNaN)) return null;
  const month = mo - 1;
  const isDst = (month > 2 && month < 10) || month === 2 || month === 10 ? isDstDate(y, month, da) : false;
  const offsetHours = isDst ? 4 : 5;
  const utcMs = Date.UTC(y, month, da, hh + offsetHours, mm);
  return (utcMs - now.getTime()) / 3_600_000;
}

function isDstDate(year: number, monthZeroBased: number, day: number): boolean {
  if (monthZeroBased > 2 && monthZeroBased < 10) return true;
  if (monthZeroBased < 2 || monthZeroBased > 10) return false;
  if (monthZeroBased === 2) {
    // DST starts on the second Sunday of March.
    const firstDay = new Date(Date.UTC(year, 2, 1)).getUTCDay();
    const secondSunday = 8 + ((7 - firstDay) % 7);
    return day >= secondSunday;
  }
  // DST ends on the first Sunday of November.
  const firstDay = new Date(Date.UTC(year, 10, 1)).getUTCDay();
  const firstSunday = 1 + ((7 - firstDay) % 7);
  return day < firstSunday;
}

export function digestBrief(brief: MarketBrief, now: Date = new Date()): BriefDigest {
  const coins: CoinDigest[] = brief.coins.map((coin) => {
    const { momentum, read } = classify(coin);
    return {
      symbol: coin.symbol.toUpperCase(),
      price: coin.price,
      marketCapRank: coin.marketCapRank,
      change24h: coin.change24h,
      change7d: coin.change7d,
      change30d: coin.change30d,
      momentum,
      read,
    };
  });

  let biggestMover24h: string | null = null;
  let biggestAbs = -1;
  const breadth = { up: 0, down: 0, flat: 0 };
  for (const coin of coins) {
    if (Math.abs(coin.change24h) > biggestAbs) {
      biggestAbs = Math.abs(coin.change24h);
      biggestMover24h = coin.symbol;
    }
    if (coin.change24h > 0) breadth.up += 1;
    else if (coin.change24h < 0) breadth.down += 1;
    else breadth.flat += 1;
  }

  const withHours = brief.events
    .map((event) => ({ ...event, hoursAway: hoursUntilEvent(event, now) }))
    .filter((event) => event.hoursAway === null || event.hoursAway >= -1)
    .sort((a, b) => (a.hoursAway ?? Infinity) - (b.hoursAway ?? Infinity));

  return {
    asOf: brief.asOf,
    coins,
    biggestMover24h,
    breadth,
    nextEvent: withHours[0] ?? null,
    highImportanceEvents48h: brief.events.filter((e) => e.importance >= 3).length,
    flags: [...brief.flags],
  };
}

/** Compact plain-text rendering of the digest, used in the CLI transcript. */
export function renderDigest(digest: BriefDigest): string {
  const lines: string[] = [`Market brief as of ${digest.asOf}`];
  for (const coin of digest.coins) {
    const sign = (n: number) => `${n >= 0 ? "+" : ""}${n.toFixed(2)}%`;
    lines.push(
      `  ${coin.symbol} $${coin.price.toLocaleString("en-US")}  24h ${sign(coin.change24h)}  ` +
        `7d ${sign(coin.change7d)}  30d ${sign(coin.change30d)}  — ${coin.read}`,
    );
  }
  lines.push(
    `  Breadth: ${digest.breadth.up} up / ${digest.breadth.down} down. Biggest 24h mover: ` +
      `${digest.biggestMover24h ?? "n/a"}.`,
  );
  if (digest.nextEvent) {
    const when =
      digest.nextEvent.hoursAway === null
        ? `${digest.nextEvent.date} (time n/a)`
        : `in ~${digest.nextEvent.hoursAway.toFixed(1)}h`;
    lines.push(
      `  Next event: ${digest.nextEvent.title} (${digest.nextEvent.category}, importance ` +
        `${digest.nextEvent.importance}) ${when}.`,
    );
  }
  for (const flag of digest.flags) lines.push(`  Flag: ${flag}`);
  return lines.join("\n");
}
