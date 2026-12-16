/**
 * AI module entry: createOrchestrator(ctx) → Orchestrator (see hub/src/context.ts).
 * Claude mode when ctx.config.anthropicApiKey is set, otherwise the deterministic mock planner.
 */
import Anthropic from '@anthropic-ai/sdk';
import type { Command, ID } from '../../../shared/protocol.ts';
import type { CreateOrchestrator, HubContext, Orchestrator } from '../context.ts';
import { runClaudeCommand } from './claude.ts';
import { budgetExceeded } from './cost.ts';
import { registerExecutors } from './executors.ts';
import { anthropicLlm, anthropicManagedApi, effortFromEnv, type Effort, type LlmClient, type ManagedApi } from './llm.ts';
import { runMockCommand } from './mock.ts';
import { SessionManager } from './sessions.ts';
import { triageMessage } from './triage.ts';
import { errorMessage } from './util.ts';

export interface OrchestratorDeps {
  /** Override the Messages API client (tests). Defaults to the SDK when an API key is configured. */
  llm?: LlmClient;
  /** Override the Managed Agents client (tests). */
  managed?: ManagedApi;
  /** Mock planner per-word streaming delay (default 15 ms). */
  mockDelayMs?: number;
  /** Mock session progress interval (default 2000 ms). */
  sessionTickMs?: number;
  /** Defaults to ORBIT_EFFORT or 'medium'. */
  effort?: Effort;
  /** Tool-loop cap (default 12). */
  maxIterations?: number;
}

export const DEFAULT_MODEL = 'claude-opus-5-5';

export function createOrchestratorWith(ctx: HubContext, deps: OrchestratorDeps = {}): Orchestrator & { dispose(): void } {
  const apiKey = ctx.config.anthropicApiKey;
  const needsClient = !!apiKey && (!deps.llm || (!deps.managed && ctx.config.managedAgentId && ctx.config.managedEnvironmentId));
  const client = needsClient ? new Anthropic({ apiKey }) : undefined;
  const llm = deps.llm ?? (client ? anthropicLlm(client) : undefined);
  const managed = deps.managed ?? (client ? anthropicManagedApi(client) : undefined);
  const model = ctx.config.model || DEFAULT_MODEL;
  const effort = deps.effort ?? effortFromEnv();
  const maxIterations = deps.maxIterations ?? 12;
  const mockDelayMs = deps.mockDelayMs ?? 15;

  const sessions = new SessionManager(ctx, {
    managed,
    agentId: ctx.config.managedAgentId,
    environmentId: ctx.config.managedEnvironmentId,
    tickMs: deps.sessionTickMs,
  });
  const running = new Map<ID, AbortController>();

  async function execute(command: Command, signal: AbortSignal): Promise<void> {
    if (llm) {
      const over = budgetExceeded(ctx);
      if (over) {
        ctx.bus.commandStep(command.id, { kind: 'error', label: 'Monthly AI budget reached', detail: over });
        ctx.bus.commandDelta(command.id, over);
        ctx.bus.setCommandState(command.id, 'error');
        return;
      }
      await runClaudeCommand(ctx, llm, command, signal, { model, effort, maxIterations });
    } else {
      await runMockCommand(ctx, command, signal, { delayMs: mockDelayMs });
    }
  }

  const orchestrator: Orchestrator & { dispose(): void } = {
    run(command) {
      if (running.has(command.id)) return;
      const ac = new AbortController();
      running.set(command.id, ac);
      void (async () => {
        try {
          await execute(command, ac.signal);
        } catch (err) {
          if (ac.signal.aborted) return;
          const msg =
            err instanceof Anthropic.APIError ? `Claude API error${err.status ? ` ${err.status}` : ''}: ${err.message}` : errorMessage(err);
          ctx.log.error(`command ${command.id} failed`, { error: msg });
          ctx.bus.commandStep(command.id, { kind: 'error', label: 'Something went wrong', detail: msg });
          ctx.bus.setCommandState(command.id, 'error');
        } finally {
          if (running.get(command.id) === ac) running.delete(command.id);
        }
      })();
    },
    cancel(commandId) {
      const ac = running.get(commandId);
      if (!ac) return;
      running.delete(commandId);
      ac.abort();
      ctx.bus.commandStep(commandId, { kind: 'error', label: 'Cancelled' });
      ctx.bus.setCommandState(commandId, 'error');
    },
    sessions: {
      start: (input) => sessions.start(input),
      send: (sessionId, text) => sessions.send(sessionId, text),
      stop: (sessionId) => sessions.stop(sessionId),
    },
    async triage(messageId) {
      await triageMessage(ctx, llm, messageId, model);
    },
    dispose() {
      for (const ac of running.values()) ac.abort();
      running.clear();
      sessions.dispose();
    },
  };

  registerExecutors(ctx, () => orchestrator);
  return orchestrator;
}

export const createOrchestrator: CreateOrchestrator = (ctx) => createOrchestratorWith(ctx);
