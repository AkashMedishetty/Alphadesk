/**
 * Command orchestrator on the Messages API: streaming manual tool loop with adaptive thinking,
 * explicit effort, strict tools (tool_choice auto — forced tool use 400s on Opus 5.5), prompt
 * caching on the stable prefix (tools + system) and server-side refusal fallbacks.
 */
import type {
  BetaContentBlock,
  BetaContentBlockParam,
  BetaMessage,
  BetaMessageParam,
  BetaToolResultBlockParam,
  BetaToolUseBlock,
} from '@anthropic-ai/sdk/resources/beta/messages/messages';
import type { Command, ID } from '../../../shared/protocol.ts';
import type { HubContext } from '../context.ts';
import { addSpend, estimateCostUsd } from './cost.ts';
import { FALLBACK_BETA, type Effort, type LlmClient } from './llm.ts';
import { SYSTEM_PROMPT, buildUserTurn } from './prompt.ts';
import { claudeTools, executeTool } from './tools.ts';
import { truncate } from './util.ts';

export interface ClaudeRunOptions {
  model: string;
  effort: Effort;
  maxIterations: number;
  maxTokens?: number;
}

let toolsCache: ReturnType<typeof claudeTools> | undefined;
/** Built once per process so the tools block is byte-identical across requests (cache hits). */
function tools(): ReturnType<typeof claudeTools> {
  toolsCache ??= claudeTools();
  return toolsCache;
}

/**
 * Prepare an assistant turn for echoing back. After a mid-output refusal fallback, model-internal
 * blocks (thinking, tool_use, unpaired server_tool_use) that precede the last `fallback` block
 * must be omitted; the fallback block itself stays where it was.
 */
export function echoContent(content: BetaContentBlock[]): BetaContentBlockParam[] {
  let lastFallback = -1;
  content.forEach((b, i) => {
    if (b.type === 'fallback') lastFallback = i;
  });
  const out: BetaContentBlockParam[] = [];
  content.forEach((b, i) => {
    if (i < lastFallback && ['thinking', 'redacted_thinking', 'tool_use', 'server_tool_use', 'mcp_tool_use'].includes(b.type)) {
      if (b.type !== 'server_tool_use') return;
      const paired = content.some((x, j) => j < lastFallback && 'tool_use_id' in x && x.tool_use_id === b.id);
      if (!paired) return;
    }
    if (b.type === 'text' && 'parsed_output' in b) {
      const { parsed_output: _drop, ...rest } = b as typeof b & { parsed_output?: unknown };
      out.push(rest as BetaContentBlockParam);
      return;
    }
    out.push(b as BetaContentBlockParam);
  });
  return out;
}

function pendingApprovals(ctx: HubContext, commandId: ID): number {
  return ctx.store.list('approvals', { commandId }).filter((a) => a.state === 'pending').length;
}

function finish(ctx: HubContext, commandId: ID, wroteText: boolean): void {
  if (!wroteText) ctx.bus.commandDelta(commandId, 'Done.');
  ctx.bus.setCommandState(commandId, pendingApprovals(ctx, commandId) > 0 ? 'waiting_approval' : 'done');
}

function recordCost(ctx: HubContext, msg: BetaMessage, model: string): void {
  addSpend(ctx, estimateCostUsd(msg.usage, msg.model ?? model));
}

/** Runs one command to completion. Returns silently when `signal` aborts (cancel handles state). */
export async function runClaudeCommand(
  ctx: HubContext,
  llm: LlmClient,
  command: Command,
  signal: AbortSignal,
  opts: ClaudeRunOptions,
): Promise<void> {
  const id = command.id;
  const env = { ctx, userId: command.userId, commandId: id, signal };
  const messages: BetaMessageParam[] = [{ role: 'user', content: buildUserTurn(ctx, command) }];
  let wroteText = false;
  let fallbackNoted = false;

  for (let round = 0; round < opts.maxIterations; round++) {
    if (signal.aborted) return;
    ctx.bus.setCommandState(id, 'thinking');
    let firstDelta = true;
    const stream = llm.stream(
      {
        model: opts.model,
        max_tokens: opts.maxTokens ?? 16_000,
        // Stable, cacheable prefix: tools then system (breakpoint on the system block).
        tools: tools(),
        system: [{ type: 'text', text: SYSTEM_PROMPT, cache_control: { type: 'ephemeral' } }],
        // Automatic breakpoint on the growing conversation for later rounds of the loop.
        cache_control: { type: 'ephemeral' },
        messages,
        thinking: { type: 'adaptive' },
        output_config: { effort: opts.effort },
        betas: [FALLBACK_BETA],
        fallbacks: 'default',
      },
      { signal },
    );
    stream.on('text', (delta) => {
      if (signal.aborted || !delta) return;
      if (firstDelta && wroteText) ctx.bus.commandDelta(id, '\n\n');
      firstDelta = false;
      wroteText = true;
      ctx.bus.commandDelta(id, delta);
    });
    const msg = await stream.finalMessage();
    if (signal.aborted) return;
    recordCost(ctx, msg, opts.model);

    const fb = msg.content.find((b) => b.type === 'fallback');
    const servedByFallback = (msg.usage.iterations ?? []).some((it) => it.type === 'fallback_message');
    if ((fb || servedByFallback) && !fallbackNoted && msg.stop_reason !== 'refusal') {
      fallbackNoted = true;
      ctx.bus.commandStep(id, { kind: 'thought', label: `Answered by fallback model ${msg.model}` });
    }

    const toolUses = msg.content.filter((b): b is BetaToolUseBlock => b.type === 'tool_use');

    if (msg.stop_reason === 'refusal') {
      // A refusal can cut a tool_use off mid-input: never run that turn's tools.
      const category = msg.stop_details && 'category' in msg.stop_details ? String(msg.stop_details.category ?? '') : '';
      ctx.bus.commandStep(id, { kind: 'error', label: 'Declined by safety filter', detail: category || undefined });
      if (!wroteText) ctx.bus.commandDelta(id, "Sorry — I can't help with that request.");
      ctx.bus.setCommandState(id, 'error');
      return;
    }

    if (msg.stop_reason === 'max_tokens') {
      if (toolUses.length > 0) {
        ctx.bus.commandStep(id, { kind: 'error', label: 'Response cut off (max_tokens)', detail: 'A tool call was truncated; nothing was executed.' });
        if (!wroteText) ctx.bus.commandDelta(id, 'That got too long for one go — try a narrower request.');
        ctx.bus.setCommandState(id, 'error');
        return;
      }
      ctx.bus.commandDelta(id, wroteText ? '\n\n_(answer truncated)_' : '_(answer truncated)_');
      ctx.bus.setCommandState(id, pendingApprovals(ctx, id) > 0 ? 'waiting_approval' : 'done');
      return;
    }

    if (msg.stop_reason === 'pause_turn') {
      messages.push({ role: 'assistant', content: echoContent(msg.content) });
      continue;
    }

    if (msg.stop_reason !== 'tool_use' || toolUses.length === 0) {
      finish(ctx, id, wroteText);
      return;
    }

    messages.push({ role: 'assistant', content: echoContent(msg.content) });
    ctx.bus.setCommandState(id, 'acting');
    const results: BetaToolResultBlockParam[] = [];
    for (const call of toolUses) {
      if (signal.aborted) return;
      const r = await executeTool(call.name, call.input, env);
      if (signal.aborted) return;
      ctx.bus.commandStep(id, {
        kind: r.ok ? 'tool' : 'error',
        label: r.label,
        detail: r.detail ? truncate(r.detail, 300) : undefined,
      });
      results.push({ type: 'tool_result', tool_use_id: call.id, content: r.content, is_error: r.ok ? undefined : true });
    }
    messages.push({ role: 'user', content: results });
  }

  ctx.bus.commandStep(id, { kind: 'error', label: `Stopped after ${opts.maxIterations} rounds` });
  finish(ctx, id, wroteText);
}
