const limit = 5 * 60_000;

/** Check wall time on access too. After system sleep, IPC may precede the timer. */
export class IdleDeadline {
  private timer?: ReturnType<typeof setTimeout>;
  private expiresAt = Infinity;

  constructor(private timeout: () => void) {}

  active() {
    if (Date.now() < this.expiresAt) return true;
    this.timeout();
    return false;
  }

  reset() {
    clearTimeout(this.timer);
    this.expiresAt = Date.now() + limit;
    this.timer = setTimeout(this.timeout, limit);
  }

  cancel() {
    clearTimeout(this.timer);
    this.expiresAt = Infinity;
  }
}
