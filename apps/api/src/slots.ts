import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import { SettingsService } from './settings.js';

/** One session limit for everything Atlas starts: replies, drafts, plans and coding agents. */
@Injectable()
export class Slots implements OnModuleDestroy {
  private readonly holders = new Set<string>();
  private readonly pumps: { rank: number; pump: () => void }[] = [];
  private timer: NodeJS.Timeout | undefined;

  constructor(@Inject(SettingsService) private readonly settings: SettingsService) {}

  get busy() {
    return this.holders.size;
  }
  get max() {
    return this.settings.get().values.maxConcurrentSessions;
  }

  /** `pump` starts what waits. The lowest rank is served first: a reply is short and the owner is waiting for it. */
  serve(rank: number, pump: () => void) {
    this.pumps.push({ rank, pump });
    this.pumps.sort((a, b) => a.rank - b.rank);
  }

  /** Also looks again regularly: a quota may be back, or the limit may have been raised. */
  open() {
    this.timer ??= setInterval(() => this.pumpAll(), 5000).unref();
    this.pumpAll();
  }

  take(id: string): boolean {
    if (this.holders.has(id)) return true;
    if (this.holders.size >= this.max) return false;
    this.holders.add(id);
    return true;
  }
  /** Gives a place back without looking for the next one. */
  drop(id: string) {
    this.holders.delete(id);
  }
  release(id: string) {
    if (this.holders.delete(id)) this.pumpAll();
  }
  pumpAll() {
    for (const { pump } of this.pumps) pump();
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }
}
