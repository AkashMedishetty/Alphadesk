/**
 * Token → USD estimates and the monthly spend ledger (kv `ai.spend.<YYYY-MM>`).
 * Prices are list prices per million tokens; unknown models are priced as the default Opus.
 */
import type { HubContext } from '../context.ts';
import { zonedParts } from '../util/time.ts';

export interface Price {
  input: number;
  output: number;
  cacheRead: number;
  /** 5-minute cache write. */
  cacheWrite: number;
}

export const PRICES: Record<string, Price> = {
  'claude-opus-5-5': { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  'claude-opus-5': { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  'claude-opus-4-8': { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  'claude-sonnet-5-5': { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  'claude-haiku-5-5': { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
};
const DEFAULT_PRICE = PRICES['claude-opus-5-5'];

export function priceFor(model: string | null | undefined): Price {
  if (!model) return DEFAULT_PRICE;
  if (PRICES[model]) return PRICES[model];
  const key = Object.keys(PRICES).find((k) => model.startsWith(k));
  return key ? PRICES[key] : DEFAULT_PRICE;
}

export interface TokenCounts {
  input_tokens?: number | null;
  output_tokens?: number | null;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
}

/** Usage shape we read: top-level counts plus optional per-attempt iterations (server-side fallbacks). */
export interface UsageLike extends TokenCounts {
  iterations?: Array<TokenCounts & { type?: string; model?: string | null }> | null;
}

export function tokensCost(t: TokenCounts, model: string | null | undefined): number {
  const p = priceFor(model);
  return (
    ((t.input_tokens ?? 0) * p.input +
      (t.output_tokens ?? 0) * p.output +
      (t.cache_read_input_tokens ?? 0) * p.cacheRead +
      (t.cache_creation_input_tokens ?? 0) * p.cacheWrite) /
    1_000_000
  );
}

/**
 * Estimated USD for one response. When `usage.iterations` is present (fallback attempts),
 * each attempt is priced at the model that ran it; otherwise the top-level counts are used.
 */
export function estimateCostUsd(usage: UsageLike | null | undefined, model: string): number {
  if (!usage) return 0;
  const its = usage.iterations ?? [];
  const priced = its.filter((i) => i.type === 'message' || i.type === 'fallback_message');
  if (priced.length > 0) return priced.reduce((sum, i) => sum + tokensCost(i, i.model ?? model), 0);
  return tokensCost(usage, model);
}

export function spendKey(now: Date, tz: string): string {
  const p = zonedParts(now, tz);
  return `ai.spend.${p.year}-${String(p.month).padStart(2, '0')}`;
}

export function monthSpend(ctx: HubContext): number {
  return ctx.store.kv.get<number>(spendKey(ctx.now(), ctx.config.timezone)) ?? 0;
}

export function addSpend(ctx: HubContext, usd: number): number {
  if (!(usd > 0)) return monthSpend(ctx);
  const key = spendKey(ctx.now(), ctx.config.timezone);
  const next = Math.round(((ctx.store.kv.get<number>(key) ?? 0) + usd) * 1e6) / 1e6;
  ctx.store.kv.set(key, next);
  return next;
}

/** Non-null message when the monthly budget is used up. */
export function budgetExceeded(ctx: HubContext): string | null {
  const budget = ctx.config.monthlyBudgetUsd;
  if (budget === undefined || budget === null || !(budget >= 0)) return null;
  const spent = monthSpend(ctx);
  if (spent < budget) return null;
  return `Monthly AI budget reached ($${spent.toFixed(2)} of $${budget.toFixed(2)} spent). Raise ORBIT_MONTHLY_BUDGET_USD or wait for next month.`;
}
