import { describe, expect, it } from "vitest";
import { digestBrief } from "../src/digest.js";
import { sampleBrief } from "./fixtures.js";

describe("digestBrief", () => {
  const now = new Date("2026-11-28T02:00:00.000Z"); // 21:00 ET on 27 Nov
  const digest = digestBrief(sampleBrief, now);

  it("classifies momentum from the alignment of the three horizons", () => {
    const bySymbol = Object.fromEntries(digest.coins.map((c) => [c.symbol, c.momentum]));
    expect(bySymbol.BTC).toBe("aligned-up");
    expect(bySymbol.ETH).toBe("aligned-down");
    expect(bySymbol.SOL).toBe("rebounding");
    expect(bySymbol.XRP).toBe("cooling");
  });

  it("computes breadth and the biggest 24h mover", () => {
    expect(digest.breadth).toEqual({ up: 2, down: 2, flat: 0 });
    expect(digest.biggestMover24h).toBe("SOL");
  });

  it("identifies the next event and counts high-importance events", () => {
    expect(digest.nextEvent?.title).toContain("Producer Price Index");
    expect(digest.nextEvent?.hoursAway).not.toBeNull();
    expect(digest.nextEvent?.hoursAway as number).toBeGreaterThan(0);
    expect(digest.nextEvent?.hoursAway as number).toBeLessThan(24);
    expect(digest.highImportanceEvents48h).toBe(1);
    expect(digest.flags).toHaveLength(1);
  });
});
