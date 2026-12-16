import type { Sys } from '../src/actions/sys.ts';
import type { ExecOptions, ExecResult } from '../src/exec.ts';

export interface Call {
  file: string;
  args: string[];
  opts?: ExecOptions;
}

/** Fake OS: records every exec; `clipboard` emulates pbcopy/pbpaste. */
export function fakeSys(platform: NodeJS.Platform = 'darwin', handler?: (c: Call) => Partial<ExecResult> | undefined) {
  const calls: Call[] = [];
  const state = { clipboard: 'initial' };
  const sys: Sys = {
    platform,
    env: {},
    which: async (n) => `/usr/bin/${n}`,
    exec: async (file, args, opts) => {
      const call = { file, args: [...args], opts };
      calls.push(call);
      const custom = handler?.(call);
      const base: ExecResult = { stdout: '', stderr: '', code: 0, signal: null, timedOut: false };
      if (custom) return { ...base, ...custom };
      if (file === 'pbpaste') return { ...base, stdout: state.clipboard };
      if (file === 'pbcopy') {
        state.clipboard = opts?.input ?? '';
        return base;
      }
      if (file === 'pmset') return { ...base, stdout: "Now drawing from 'Battery Power'\n -InternalBattery-0 (id=1)\t64%; discharging; 3:10 remaining present: true\n" };
      return base;
    },
  };
  return { sys, calls, state };
}
