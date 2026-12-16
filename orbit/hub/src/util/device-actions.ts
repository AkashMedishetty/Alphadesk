/**
 * The exact argument shapes the hub sends to desktop helpers, shared by the REST route, the AI tool
 * and the `run_on_device` approval executor. Every schema is strict: what the human approves (the
 * summary / editable text built from these args) is exactly what the helper receives — no hidden
 * `argv`, `args` or `cwd` keys can ride along.
 */
import { z } from 'zod';
import type { HelperAction, ID } from '../../../shared/protocol.ts';

const webUrl = z
  .string()
  .trim()
  .max(2000)
  .refine((u) => /^https?:\/\/[^\s]+$/i.test(u), 'url must be an http(s) URL');

export const DEVICE_ACTION_ARGS = {
  run: z.object({ command: z.string().trim().min(1).max(8000) }).strict(),
  notify: z.object({ title: z.string().max(200).optional(), body: z.string().max(1000).optional() }).strict(),
  open_url: z.object({ url: webUrl }).strict(),
  'clipboard.set': z.object({ text: z.string().max(100_000) }).strict(),
  'clipboard.get': z.object({}).strict(),
  remote_desktop: z.object({}).strict(),
  status: z.object({}).strict(),
} satisfies Record<HelperAction, z.ZodType>;

/**
 * Actions with an effect a human must decide on: an owner's own tap runs them (except `run`, which
 * always needs an approval); anyone else — a member or the AI — gets an owner-only approval.
 */
export const GATED_ACTIONS: readonly HelperAction[] = ['run', 'open_url', 'clipboard.set', 'clipboard.get', 'remote_desktop'];

export type DeviceArgs = Record<string, unknown>;

/** Validates args for `action`; returns the normalized args or an error message. */
export function checkDeviceArgs(action: HelperAction, args: unknown): { ok: true; args: DeviceArgs } | { ok: false; error: string } {
  const schema = DEVICE_ACTION_ARGS[action] as z.ZodType;
  const res = schema.safeParse(args ?? {});
  if (res.success) return { ok: true, args: res.data as DeviceArgs };
  const issue = res.error.issues[0];
  const where = issue?.path.length ? `${issue.path.join('.')}: ` : '';
  return { ok: false, error: `${action}: ${where}${issue?.message ?? 'invalid arguments'}` };
}

/** The field a human may edit before approving, per action. */
const EDITABLE: Partial<Record<HelperAction, string>> = { run: 'command', open_url: 'url', 'clipboard.set': 'text' };

/** Human-readable preview built only from the args that will be sent. */
export function describeDeviceAction(action: HelperAction, args: DeviceArgs, device: { name: string; platform?: string }): { title: string; summary: string; editableText?: string } {
  const on = `${device.name}${device.platform ? ` (${device.platform})` : ''}`;
  switch (action) {
    case 'run':
      return { title: `Run on ${device.name}`, summary: `$ ${String(args.command)}`, editableText: String(args.command) };
    case 'open_url':
      return { title: `Open link on ${device.name}`, summary: `Open ${String(args.url)} on ${on}`, editableText: String(args.url) };
    case 'clipboard.set':
      return { title: `Copy to ${device.name} clipboard`, summary: `Replace the clipboard on ${on} with:\n\n${String(args.text)}`, editableText: String(args.text) };
    case 'clipboard.get':
      return { title: `Read ${device.name} clipboard`, summary: `Read the current clipboard of ${on}` };
    case 'remote_desktop':
      return { title: `Remote desktop on ${device.name}`, summary: `Start the remote-desktop host (Sunshine) on ${on}` };
    default:
      return { title: `${action} on ${device.name}`, summary: `${action} on ${on}` };
  }
}

/**
 * What an approved `run_on_device` approval sends: `payload.action` (default 'run' for approvals
 * created before actions were generalized), `payload.args` with the human's edit applied, re-validated
 * with the strict schema so the executor fails closed on anything unexpected.
 */
export function approvedDeviceRequest(payload: Record<string, unknown>, editedText?: string): { deviceId: ID; action: HelperAction; args: DeviceArgs } {
  const deviceId = payload.deviceId;
  if (typeof deviceId !== 'string' || !deviceId) throw new Error('payload.deviceId missing');
  const action = (payload.action ?? 'run') as HelperAction;
  if (!(action in DEVICE_ACTION_ARGS)) throw new Error(`payload.action "${String(action)}" is not a helper action`);
  const args: DeviceArgs = { ...((payload.args ?? {}) as DeviceArgs) };
  const field = EDITABLE[action];
  if (field && editedText !== undefined && editedText.trim()) args[field] = editedText;
  const checked = checkDeviceArgs(action, args);
  if (!checked.ok) throw new Error(checked.error);
  return { deviceId, action, args: checked.args };
}
