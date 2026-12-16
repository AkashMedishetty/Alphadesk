/**
 * Sliding-window counters for the unauthenticated endpoints (pairing, bootstrap).
 * In memory on purpose: a restart resets them, which is fine for brute-force/abuse limits.
 */
export class RateLimiter {
  private hits = new Map<string, number[]>();

  constructor(
    readonly limit: number,
    readonly windowMs: number,
    private now: () => number = () => Date.now(),
  ) {}

  private recent(key: string): number[] {
    const cutoff = this.now() - this.windowMs;
    const list = (this.hits.get(key) ?? []).filter((t) => t > cutoff);
    if (list.length) this.hits.set(key, list);
    else this.hits.delete(key);
    return list;
  }

  /** True while `key` is below the limit (does not record a hit). */
  allowed(key: string): boolean {
    return this.recent(key).length < this.limit;
  }

  /** Records a hit for `key`. */
  hit(key: string): void {
    const list = this.recent(key);
    list.push(this.now());
    this.hits.set(key, list);
    if (this.hits.size > 10_000) this.prune();
  }

  /** Records a hit and returns whether it was within the limit. */
  take(key: string): boolean {
    if (!this.allowed(key)) return false;
    this.hit(key);
    return true;
  }

  private prune(): void {
    for (const key of [...this.hits.keys()]) this.recent(key);
  }
}
