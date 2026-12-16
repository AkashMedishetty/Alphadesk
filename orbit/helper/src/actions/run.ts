/**
 * `run` — executes a command on this computer. Three independent safety layers:
 *  1. Hub: a `run` request is only ever sent by the approval executor, i.e. after a human approved
 *     the exact command in Orbit (see hub/src/core/routes.ts → 'run_on_device').
 *  2. This device: refused unless the local config has `allowRun: true` (default false), and
 *     restricted to `allowedCommands` when that list is non-empty.
 *  3. No shell by default: the command is split into argv and executed directly, so `;`, `|`,
 *     `$(...)` etc. are not interpreted. A shell is used only when the owner opted in (`runShell`).
 * The request carries exactly `{ command }` — the string the human approved. Any other key (argv,
 * args, cwd…) is refused, so nothing can run that differs from what was shown in the approval.
 */
import path from 'node:path';
import type { HelperConfig } from '../config.ts';
import { SpawnError } from '../exec.ts';
import { ActionError, type Sys } from './sys.ts';

export const RUN_TIMEOUT_MS = 120_000;
export const OUTPUT_LIMIT = 20 * 1024;

export interface RunResult {
  command: string;
  exitCode: number | null;
  signal: string | null;
  timedOut: boolean;
  durationMs: number;
  stdout: string;
  stderr: string;
  truncated: boolean;
}

/**
 * POSIX-ish word splitting without expansion: whitespace separates words; single quotes are literal;
 * double quotes allow \" and \; a backslash outside quotes escapes the next char.
 * Returns `operators: true` if an unquoted shell operator (| & ; < > ` $( ) was seen.
 */
export function splitCommand(input: string): { argv: string[]; operators: boolean } {
  const argv: string[] = [];
  let cur = '';
  let inWord = false;
  let operators = false;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (ch === "'") {
      const end = input.indexOf("'", i + 1);
      if (end < 0) throw new ActionError('Unterminated single quote in command');
      cur += input.slice(i + 1, end);
      inWord = true;
      i = end;
    } else if (ch === '"') {
      inWord = true;
      let j = i + 1;
      for (; j < input.length && input[j] !== '"'; j++) {
        if (input[j] === '\\' && (input[j + 1] === '"' || input[j + 1] === '\\')) j++;
        cur += input[j];
      }
      if (j >= input.length) throw new ActionError('Unterminated double quote in command');
      i = j;
    } else if (ch === '\\' && i + 1 < input.length) {
      cur += input[++i];
      inWord = true;
    } else if (/\s/.test(ch)) {
      if (inWord) argv.push(cur);
      cur = '';
      inWord = false;
    } else {
      if ('|&;<>`'.includes(ch) || (ch === '$' && input[i + 1] === '(')) operators = true;
      cur += ch;
      inWord = true;
    }
  }
  if (inWord) argv.push(cur);
  return { argv, operators };
}

export function truncate(s: string, limit = OUTPUT_LIMIT): { text: string; truncated: boolean } {
  if (Buffer.byteLength(s, 'utf8') <= limit) return { text: s, truncated: false };
  // keep the tail: the end of the output (errors, summaries) is usually what matters
  const buf = Buffer.from(s, 'utf8');
  const tail = buf.subarray(buf.length - limit).toString('utf8').replace(/^�+/, '');
  return { text: `…[truncated ${buf.length - limit} bytes]\n${tail}`, truncated: true };
}

function exeName(file: string, platform: NodeJS.Platform): string {
  const base = (platform === 'win32' ? path.win32 : path.posix).basename(file);
  return platform === 'win32' ? base.toLowerCase().replace(/\.(exe|cmd|bat|com)$/, '') : base;
}

/** Keys a run request may carry. */
const RUN_KEYS = new Set(['command']);

/** Resolves the argv to execute (or the shell invocation), enforcing the local policy. */
export function planRun(cfg: Pick<HelperConfig, 'allowRun' | 'runShell' | 'allowedCommands'>, args: Record<string, unknown>, platform: NodeJS.Platform): { file: string; argv: string[]; display: string } {
  if (!cfg.allowRun) throw new ActionError('run disabled on this device');

  const extra = Object.keys(args ?? {}).filter((k) => !RUN_KEYS.has(k));
  if (extra.length) throw new ActionError(`Unexpected run argument(s): ${extra.join(', ')} — only "command" is accepted`);
  if (typeof args.command !== 'string') throw new ActionError('"command" (string) is required');
  const display = args.command.trim();
  let useShell = false;
  const split = splitCommand(display);
  const argv = split.argv;
  if (split.operators) {
    if (!cfg.runShell) {
      throw new ActionError('This command uses shell operators (| ; & > $( )…) but shell mode is off on this device. Enable it with: orbit-helper config set runShell true');
    }
    useShell = true;
  }
  if (argv.length === 0 || !argv[0]) throw new ActionError('Empty command');
  if (display.length > 8000) throw new ActionError('Command too long');

  const allow = cfg.allowedCommands.map((c) => (platform === 'win32' ? c.toLowerCase() : c));
  if (allow.length > 0) {
    if (useShell) throw new ActionError('Shell commands are not allowed when an allowedCommands list is set');
    // A path (/tmp/x/git, ./git, C:\\Downloads\\git.exe) would let any binary with an allowed name run:
    // only bare names, resolved on this device's PATH, can match the list.
    if (/[\\/:]/.test(argv[0])) throw new ActionError(`"${argv[0]}": use the bare command name (resolved on PATH) when an allowedCommands list is set`);
    const name = exeName(argv[0], platform);
    if (!allow.includes(name)) throw new ActionError(`"${name}" is not in this device's allowedCommands list`);
  }

  if (useShell) {
    if (platform === 'win32') return { file: 'powershell.exe', argv: ['-NoProfile', '-NonInteractive', '-Command', display], display };
    return { file: '/bin/sh', argv: ['-c', display], display };
  }
  return { file: argv[0], argv: argv.slice(1), display };
}

export async function run(sys: Sys, cfg: Pick<HelperConfig, 'allowRun' | 'runShell' | 'allowedCommands'>, args: Record<string, unknown>): Promise<RunResult> {
  const plan = planRun(cfg, args, sys.platform);
  const timeoutMs = RUN_TIMEOUT_MS;
  const started = Date.now();
  let r;
  try {
    r = await sys.exec(plan.file, plan.argv, { timeoutMs, maxBuffer: 32 * 1024 * 1024 });
  } catch (err) {
    if (err instanceof SpawnError) {
      if (err.code === 'ENOENT') throw new ActionError(`Command not found: ${plan.file}`);
      // Node refuses to execFile .cmd/.bat (npm, yarn…) without a shell on Windows.
      const hint = sys.platform === 'win32' && err.code === 'EINVAL' ? ' — .cmd/.bat programs need shell mode (orbit-helper config set runShell true)' : '';
      throw new ActionError(`Could not start ${plan.file}: ${err.code ?? err.message}${hint}`);
    }
    throw err;
  }
  const out = truncate(r.stdout);
  const errOut = truncate(r.stderr);
  return {
    command: plan.display,
    exitCode: r.code,
    signal: r.signal,
    timedOut: r.timedOut,
    durationMs: Date.now() - started,
    stdout: out.text,
    stderr: errOut.text,
    truncated: out.truncated || errOut.truncated,
  };
}
