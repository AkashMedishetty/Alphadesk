/**
 * Small HTTP layer shared by the integrations: global fetch + per-attempt timeout
 * (AbortSignal.timeout), retries with exponential backoff on 429/5xx (max 3 retries,
 * honouring Retry-After), and error messages that never contain secrets.
 */

export type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>;

export interface HttpDeps {
  fetch: FetchLike;
  sleep: (ms: number) => Promise<void>;
  /** Values that must never appear in logs or error messages (tokens, secrets). */
  secrets: () => string[];
}

export interface RequestOptions {
  method?: string;
  headers?: Record<string, string>;
  /** JSON-serialised when it is a plain object; sent as-is for strings / URLSearchParams. */
  body?: unknown;
  timeoutMs?: number;
  /** Max retries after the first attempt for 429/5xx (default 3). */
  retries?: number;
  /**
   * Retry on network errors / timeouts too. Default: only for GET, because a timed-out POST
   * (e.g. a WhatsApp send) may already have been delivered.
   */
  retryNetworkErrors?: boolean;
  /** Label used in error messages, e.g. "WhatsApp" or "Gmail". */
  service: string;
}

export const DEFAULT_TIMEOUT_MS = 15_000;
export const MAX_RETRIES = 3;
const BASE_BACKOFF_MS = 500;
const MAX_BACKOFF_MS = 30_000;

/** An HTTP / provider error. `message` is safe to show to users (redacted). */
export class IntegrationError extends Error {
  readonly status?: number;
  readonly code?: number | string;
  readonly service: string;
  constructor(service: string, message: string, opts: { status?: number; code?: number | string } = {}) {
    super(message);
    this.name = 'IntegrationError';
    this.service = service;
    this.status = opts.status;
    this.code = opts.code;
  }
}

/** Thrown by every method of an integration whose config is absent. */
export class NotConfiguredError extends Error {
  constructor(what: string, envHint: string) {
    super(`${what} is not configured. Set ${envHint} on the hub (see docs/integrations.md).`);
    this.name = 'NotConfiguredError';
  }
}

const TOKEN_PATTERNS: Array<[RegExp, string]> = [
  [/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, '$1[redacted]'],
  [/((?:access|refresh|id)_token["']?\s*[:=]\s*["']?)[^"'&\s,}]+/gi, '$1[redacted]'],
  [/((?:client_secret|code|code_verifier)=)[^&\s]+/gi, '$1[redacted]'],
  [/\bya29\.[A-Za-z0-9._-]+/g, '[redacted]'], // Google access tokens
  [/\b1\/\/[A-Za-z0-9._-]{20,}/g, '[redacted]'], // Google refresh tokens
  [/\bEAA[A-Za-z0-9]{20,}/g, '[redacted]'], // Meta access tokens
];

/** Removes known secret values and anything token-shaped from a string. */
export function redact(text: string, secrets: string[] = []): string {
  let out = text;
  for (const s of secrets) {
    if (s && s.length >= 6) out = out.split(s).join('[redacted]');
  }
  for (const [re, rep] of TOKEN_PATTERNS) out = out.replace(re, rep);
  return out;
}

export function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return typeof err === 'string' ? err : JSON.stringify(err);
}

export const realSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function isRetryableStatus(status: number): boolean {
  return status === 429 || (status >= 500 && status <= 599);
}

function retryAfterMs(res: Response): number | undefined {
  const h = res.headers.get('retry-after');
  if (!h) return undefined;
  const secs = Number(h);
  if (Number.isFinite(secs)) return Math.max(0, secs * 1000);
  const at = Date.parse(h);
  return Number.isFinite(at) ? Math.max(0, at - Date.now()) : undefined;
}

export function backoffMs(attempt: number, res?: Response): number {
  const fromHeader = res ? retryAfterMs(res) : undefined;
  if (fromHeader !== undefined) return Math.min(fromHeader, MAX_BACKOFF_MS);
  const exp = BASE_BACKOFF_MS * 2 ** attempt;
  const jitter = Math.floor(Math.random() * BASE_BACKOFF_MS);
  return Math.min(exp + jitter, MAX_BACKOFF_MS);
}

function encodeBody(body: unknown, headers: Record<string, string>): BodyInit | undefined {
  if (body === undefined) return undefined;
  if (typeof body === 'string' || body instanceof URLSearchParams) return body;
  if (!Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')) headers['content-type'] = 'application/json';
  return JSON.stringify(body);
}

/**
 * Performs a request with timeout + retries. Resolves with the final Response for any status
 * (callers decide how to turn non-2xx into an error). Rejects with a redacted IntegrationError
 * on network failure / timeout after retries.
 */
export async function requestWithRetry(deps: HttpDeps, url: string, opts: RequestOptions): Promise<Response> {
  const method = (opts.method ?? 'GET').toUpperCase();
  const retries = opts.retries ?? MAX_RETRIES;
  const retryNetwork = opts.retryNetworkErrors ?? method === 'GET';
  const headers: Record<string, string> = { ...(opts.headers ?? {}) };
  const body = encodeBody(opts.body, headers);
  let attempt = 0;
  for (;;) {
    let res: Response;
    try {
      res = await deps.fetch(url, {
        method,
        headers,
        body,
        signal: AbortSignal.timeout(opts.timeoutMs ?? DEFAULT_TIMEOUT_MS),
      });
    } catch (err) {
      if (retryNetwork && attempt < retries) {
        await deps.sleep(backoffMs(attempt));
        attempt++;
        continue;
      }
      const name = err instanceof Error ? err.name : '';
      const reason =
        name === 'TimeoutError' || name === 'AbortError'
          ? `timed out after ${opts.timeoutMs ?? DEFAULT_TIMEOUT_MS} ms`
          : errorMessage(err);
      throw new IntegrationError(opts.service, redact(`${opts.service} request failed: ${reason}`, deps.secrets()));
    }
    if (isRetryableStatus(res.status) && attempt < retries) {
      const wait = backoffMs(attempt, res);
      await res.body?.cancel().catch(() => undefined);
      await deps.sleep(wait);
      attempt++;
      continue;
    }
    return res;
  }
}

/** Reads a response body as JSON (or undefined when empty / not JSON). */
export async function readJson(res: Response): Promise<unknown> {
  const text = await res.text().catch(() => '');
  if (!text) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

export function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export function str(v: unknown): string | undefined {
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}
