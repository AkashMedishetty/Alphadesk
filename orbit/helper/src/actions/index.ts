import type { HelperAction } from '../../../shared/protocol.ts';
import type { HelperConfig } from '../config.ts';
import { findExecutable, realExec } from '../exec.ts';
import { clipboardGet, clipboardSet } from './clipboard.ts';
import { notify } from './notify.ts';
import { openUrl } from './open-url.ts';
import { remoteDesktop } from './remote-desktop.ts';
import { run } from './run.ts';
import { collectStatus } from './status.ts';
import { ActionError, type Sys } from './sys.ts';

export { ActionError } from './sys.ts';
export type { Sys } from './sys.ts';

export function realSys(): Sys {
  return { exec: realExec, platform: process.platform, env: process.env, which: (n) => findExecutable(n) };
}

/** Capabilities advertised in helper.status (shown on the device card, used by the AI to pick actions). */
export function capabilities(cfg: Pick<HelperConfig, 'allowRun' | 'syncClipboard'>): string[] {
  const caps = ['notify', 'open_url', 'status', 'remote-desktop'];
  if (cfg.syncClipboard) caps.push('clipboard');
  if (cfg.allowRun) caps.push('run');
  return caps;
}

export interface ActionContext {
  sys: Sys;
  cfg: HelperConfig;
  version: string;
  /** Called after clipboard.set so the watcher does not echo the hub's own text back. */
  onClipboardSet?: (text: string) => void;
  remoteDesktop?: typeof remoteDesktop;
}

export const ACTIONS: readonly HelperAction[] = ['notify', 'clipboard.set', 'clipboard.get', 'open_url', 'run', 'remote_desktop', 'status'];

/** Executes one helper.request. Throws ActionError (message shown to the user) on refusal/failure. */
export async function handleAction(ctx: ActionContext, action: HelperAction, rawArgs: unknown): Promise<unknown> {
  const args = rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs) ? (rawArgs as Record<string, unknown>) : {};
  switch (action) {
    case 'notify':
      return notify(ctx.sys, args);
    case 'clipboard.get':
      if (!ctx.cfg.syncClipboard) throw new ActionError('clipboard sharing is disabled on this device');
      return { text: await clipboardGet(ctx.sys) };
    case 'clipboard.set': {
      if (!ctx.cfg.syncClipboard) throw new ActionError('clipboard sharing is disabled on this device');
      const text = args.text;
      if (typeof text !== 'string') throw new ActionError('"text" must be a string');
      ctx.onClipboardSet?.(text);
      await clipboardSet(ctx.sys, text);
      return { ok: true, length: text.length };
    }
    case 'open_url':
      return openUrl(ctx.sys, args);
    case 'run':
      return run(ctx.sys, ctx.cfg, args);
    case 'remote_desktop':
      return (ctx.remoteDesktop ?? remoteDesktop)(ctx.sys);
    case 'status':
      return { status: await collectStatus(ctx.sys, { reportFrontApp: ctx.cfg.reportFrontApp, version: ctx.version }), capabilities: capabilities(ctx.cfg) };
    default:
      throw new ActionError(`Unsupported action: ${String(action)}`);
  }
}
