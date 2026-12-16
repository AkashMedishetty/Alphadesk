/**
 * Narrow seams over the Anthropic SDK so the orchestrator, triage and sessions can be tested
 * with fakes. The real implementations are thin pass-throughs to @anthropic-ai/sdk.
 */
import type Anthropic from '@anthropic-ai/sdk';
import type {
  BetaMessage,
  BetaMessageStreamParams,
  MessageCreateParamsNonStreaming,
} from '@anthropic-ai/sdk/resources/beta/messages/messages';
import type {
  BetaManagedAgentsEventParams,
  BetaManagedAgentsStreamSessionEvents,
} from '@anthropic-ai/sdk/resources/beta/sessions/events';

export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';
export const EFFORTS: readonly Effort[] = ['low', 'medium', 'high', 'xhigh', 'max'];

/** Server-side refusal fallback: re-run a policy-declined request on Anthropic's recommended model. */
export const FALLBACK_BETA = 'server-side-fallback-2026-07-01';

export function effortFromEnv(env: NodeJS.ProcessEnv = process.env): Effort {
  const v = env.ORBIT_EFFORT?.trim().toLowerCase();
  return (EFFORTS as readonly string[]).includes(v ?? '') ? (v as Effort) : 'medium';
}

export interface LlmStream {
  on(event: 'text', listener: (delta: string) => void): unknown;
  finalMessage(): Promise<BetaMessage>;
  abort(): void;
}

export interface LlmClient {
  stream(params: BetaMessageStreamParams, opts?: { signal?: AbortSignal }): LlmStream;
  create(params: MessageCreateParamsNonStreaming, opts?: { signal?: AbortSignal }): Promise<BetaMessage>;
}

export function anthropicLlm(client: Anthropic): LlmClient {
  return {
    stream(params, opts) {
      const s = client.beta.messages.stream(params, { signal: opts?.signal });
      return {
        on: (event, listener) => s.on(event, (delta: string) => listener(delta)),
        finalMessage: () => s.finalMessage(),
        abort: () => s.abort(),
      };
    },
    create(params, opts) {
      return client.beta.messages.create(params, { signal: opts?.signal });
    },
  };
}

export type ManagedEvent = BetaManagedAgentsStreamSessionEvents;
export type ManagedEventParams = BetaManagedAgentsEventParams;

/** The Managed Agents calls Orbit uses (beta; the SDK adds the managed-agents beta header). */
export interface ManagedApi {
  createSession(input: { agentId: string; environmentId: string; title: string }): Promise<{ id: string }>;
  /** Opens the live SSE stream (only events after it opens). */
  openStream(sessionId: string, signal: AbortSignal): Promise<AsyncIterable<ManagedEvent>>;
  /** Full persisted history, oldest first (for lossless reconnect). */
  history(sessionId: string): AsyncIterable<ManagedEvent>;
  send(sessionId: string, events: ManagedEventParams[]): Promise<void>;
}

export function anthropicManagedApi(client: Anthropic): ManagedApi {
  return {
    async createSession({ agentId, environmentId, title }) {
      const s = await client.beta.sessions.create({ agent: agentId, environment_id: environmentId, title });
      return { id: s.id };
    },
    async openStream(sessionId, signal) {
      return client.beta.sessions.events.stream(sessionId, {}, { signal });
    },
    history(sessionId) {
      return client.beta.sessions.events.list(sessionId);
    },
    async send(sessionId, events) {
      await client.beta.sessions.events.send(sessionId, { events });
    },
  };
}
