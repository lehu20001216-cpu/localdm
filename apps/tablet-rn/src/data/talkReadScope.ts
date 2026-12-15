/** Only ephemeral conversation reads share this lifetime. Never pass it to a write. */
export class TalkReadScope {
  private controller = new AbortController();
  private transitions = 0;
  private barrier: object | null = null;

  get signal() { return this.controller.signal; }
  get snapshotTicket() { return this.barrier; }

  private renew(): boolean {
    if (this.transitions || this.barrier || !this.signal.aborted) return false;
    this.controller = new AbortController();
    return true;
  }

  /** A replacement identity is already known (e.g. the live frame is authoritative). */
  replace() {
    this.controller.abort();
    this.renew();
  }

  /** Concurrent actions must all settle before reads resume. */
  pause() {
    this.transitions++;
    this.controller.abort();
    return () => {
      this.transitions--;
      return this.renew();
    };
  }

  /** A poll started before the transition must not reopen the previous scope. */
  awaitSnapshot() {
    this.barrier = {};
    this.controller.abort();
  }

  acceptSnapshot(ticket: object | null): boolean {
    if (!ticket || this.barrier !== ticket) return false;
    this.barrier = null;
    return this.renew();
  }
}
