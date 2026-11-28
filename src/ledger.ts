/**
 * Session cost ledger. Every paid call the agent makes is recorded with its
 * settlement proof, and the running total is printed after each answer —
 * an agent that spends real money should always be able to say exactly how
 * much it has spent, on what, and where the receipts are.
 */

export interface LedgerEntry {
  at: Date;
  resource: string;
  amountAtomic: bigint;
  payTo: string;
  settlementTx: string | null;
}

const formatUsd = (atomic: bigint) => `$${(Number(atomic) / 1_000_000).toFixed(2)}`;

export class CostLedger {
  private readonly entries: LedgerEntry[] = [];

  record(entry: LedgerEntry): void {
    this.entries.push(entry);
  }

  get count(): number {
    return this.entries.length;
  }

  get totalAtomic(): bigint {
    return this.entries.reduce((sum, e) => sum + e.amountAtomic, 0n);
  }

  all(): readonly LedgerEntry[] {
    return this.entries;
  }

  /** One-line summary, e.g. `Session spend: $0.02 across 2 paid calls.` */
  summary(): string {
    if (this.entries.length === 0) return "Session spend: $0.00 (no paid calls yet).";
    return (
      `Session spend: ${formatUsd(this.totalAtomic)} across ${this.entries.length} paid ` +
      `call${this.entries.length === 1 ? "" : "s"}.`
    );
  }

  /** Full receipt list with Basescan links for each settlement. */
  receipts(): string {
    if (this.entries.length === 0) return this.summary();
    const lines = this.entries.map((e, i) => {
      const proof = e.settlementTx
        ? `settlement https://basescan.org/tx/${e.settlementTx}`
        : "settlement proof not returned by facilitator";
      return `  ${i + 1}. ${e.resource} — ${formatUsd(e.amountAtomic)} to ${e.payTo} — ${proof}`;
    });
    return [this.summary(), ...lines].join("\n");
  }
}
