/**
 * Typed errors so callers (and the CLI) can distinguish *why* a paid call
 * stopped: a refused challenge is a different event from a network failure,
 * and both differ from "we signed once and the paid retry failed" — the one
 * case where money may already be moving and a human should look.
 */

export class GuardError extends Error {
  readonly code = "GUARD_REFUSED";
  constructor(message: string) {
    super(message);
    this.name = "GuardError";
  }
}

export class PaymentError extends Error {
  readonly code = "PAYMENT_FAILED";
  /**
   * True once a payment authorization has been signed and sent. After that
   * point this code never signs again — a human decides what happens next.
   */
  readonly authorizationSent: boolean;
  constructor(message: string, authorizationSent = false) {
    super(message);
    this.name = "PaymentError";
    this.authorizationSent = authorizationSent;
  }
}

export class NetworkError extends Error {
  readonly code = "NETWORK_FAILED";
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "NetworkError";
  }
}

export class ConfigError extends Error {
  readonly code = "CONFIG_INVALID";
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}
