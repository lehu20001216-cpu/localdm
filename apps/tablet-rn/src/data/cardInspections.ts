import type { CardInspectSource, TabletApi } from './api';
import { getPref, removePref, setPref } from './storage';

export interface InspectionScope {
  sessionId: string;
  generation: number;
  roleId: string;
  claimEpoch: number;
}
interface Receipt {
  cardId: string;
  source: CardInspectSource;
  firstSeenAt: string;
}

export function inspectionKey(api: TabletApi, scope: InspectionScope): string {
  return 'localdm.inspections.' + JSON.stringify([
    api.base, api.device, scope.sessionId, scope.generation, scope.roleId, scope.claimEpoch,
  ]);
}

// Receipts contain only IDs, a timestamp and an entry point. Never cache card text here.
// A poll after reconnect can only flush the exact same device/session/role/claim.
export class CardInspectionQueue {
  readonly key: string;
  private pending = new Map<string, Receipt>();
  private confirmed = new Set<string>();
  private writing: Promise<void> = Promise.resolve();
  private sending = new Set<string>();
  private readonly loaded: Promise<void>;

  constructor(
    private api: TabletApi,
    private scope: InspectionScope,
    private current: () => boolean,
    private changed: () => void,
  ) {
    this.key = inspectionKey(api, scope);
    this.loaded = this.restore();
  }

  private async restore() {
    const raw = await getPref(this.key);
    if (!raw || !this.current()) return;
    try {
      const rows = JSON.parse(raw);
      if (!Array.isArray(rows)) return;
      for (const row of rows) {
        if (typeof row?.cardId !== 'string' || !row.cardId ||
            !['cards', 'chat', 'whisper'].includes(row.source) ||
            typeof row.firstSeenAt !== 'string' || !Number.isFinite(Date.parse(row.firstSeenAt))) continue;
        this.pending.set(row.cardId, row);
      }
    } catch { return; }
    if (this.pending.size) this.changed();
  }

  private save() {
    // Serialize writes so that an earlier, slower snapshot cannot resurrect an ACKed row.
    this.writing = this.writing.then(async () => {
      if (!this.current()) return;
      if (this.pending.size) await setPref(this.key, JSON.stringify([...this.pending.values()]));
      else await removePref(this.key);
    });
    return this.writing;
  }

  belongsTo(api: TabletApi): boolean {
    return this.api === api;
  }

  has(id: string) {
    return this.current() && (this.pending.has(id) || this.confirmed.has(id));
  }

  async enqueue(cardId: string, source: CardInspectSource) {
    const firstSeenAt = new Date().toISOString();
    await this.loaded;
    if (!this.current() || this.confirmed.has(cardId)) return;
    if (!this.pending.has(cardId)) {
      this.pending.set(cardId, { cardId, source, firstSeenAt });
      this.changed();
      await this.save();
    }
    await this.report(cardId);
  }

  async flush() {
    await this.loaded;
    for (const id of this.pending.keys()) {
      if (!this.current()) return;
      await this.report(id);
    }
  }

  private async report(id: string) {
    const receipt = this.pending.get(id);
    if (!receipt || !this.current() || this.sending.has(id)) return;
    this.sending.add(id);
    const { sessionId, generation, claimEpoch, roleId } = this.scope;
    try {
      await this.writing;
      if (!this.current()) return;
      const response = await this.api.inspectCard(id, receipt.source, {
        sessionId, generation, claimEpoch, firstSeenAt: receipt.firstSeenAt,
      });
      if (!this.current()) return;
      if (response.status === 200) {
        const ack = JSON.parse(await response.text());
        if (!this.current() || ack?.ok !== true || ack.inspected !== true ||
            ack.cardId !== id || ack.roleId !== roleId || ack.claimEpoch !== claimEpoch) return;
        this.confirmed.add(id);
        this.api.clearEtags();
      } else if (![400, 403, 404, 409, 410].includes(response.status)) return;
      this.pending.delete(id);
      await this.save();
      if (this.current() && !this.confirmed.has(id)) this.changed();
    } catch {
      // Timeout, malformed response or network failure: retry with the original time on next poll.
    } finally {
      this.sending.delete(id);
    }
  }
}
