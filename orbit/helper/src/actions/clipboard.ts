import { ActionError, PS_FLAGS, type Sys } from './sys.ts';

export const MAX_CLIPBOARD = 100_000; // matches the hub's cap

interface ClipTool {
  get: [string, string[]];
  set: [string, string[]];
}

async function linuxTool(sys: Sys): Promise<ClipTool> {
  if (sys.env.WAYLAND_DISPLAY) {
    const paste = await sys.which('wl-paste');
    const copy = await sys.which('wl-copy');
    if (paste && copy) return { get: [paste, ['--no-newline']], set: [copy, []] };
  }
  const xclip = await sys.which('xclip');
  if (xclip) return { get: [xclip, ['-selection', 'clipboard', '-o']], set: [xclip, ['-selection', 'clipboard', '-i']] };
  const xsel = await sys.which('xsel');
  if (xsel) return { get: [xsel, ['--clipboard', '--output']], set: [xsel, ['--clipboard', '--input']] };
  throw new ActionError('No clipboard tool found — install wl-clipboard (Wayland) or xclip (X11)');
}

async function tool(sys: Sys): Promise<ClipTool> {
  if (sys.platform === 'darwin') return { get: ['pbpaste', []], set: ['pbcopy', []] };
  if (sys.platform === 'win32') {
    return {
      get: ['powershell.exe', [...PS_FLAGS, '[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-Clipboard -Raw']],
      // Text is read from stdin, never embedded in the script.
      set: ['powershell.exe', [...PS_FLAGS, '[Console]::InputEncoding=[Text.Encoding]::UTF8; Set-Clipboard -Value ([Console]::In.ReadToEnd())']],
    };
  }
  return linuxTool(sys);
}

export async function clipboardGet(sys: Sys): Promise<string> {
  const [file, args] = (await tool(sys)).get;
  const r = await sys.exec(file, args, { timeoutMs: 5000 });
  // xclip exits 1 with "target STRING not available" when the clipboard is empty/non-text
  if (r.code !== 0) {
    if (/not available|nothing is copied|no selection/i.test(r.stderr)) return '';
    throw new ActionError(`Reading clipboard failed: ${r.stderr.trim() || `exit ${r.code}`}`);
  }
  let text = r.stdout;
  if (sys.platform === 'win32') text = text.replace(/\r?\n$/, ''); // Get-Clipboard output adds a newline
  return text.length > MAX_CLIPBOARD ? text.slice(0, MAX_CLIPBOARD) : text;
}

export async function clipboardSet(sys: Sys, text: string): Promise<void> {
  if (typeof text !== 'string') throw new ActionError('"text" must be a string');
  const [file, args] = (await tool(sys)).set;
  const r = await sys.exec(file, args, { input: text.slice(0, MAX_CLIPBOARD), timeoutMs: 5000 });
  if (r.code !== 0) throw new ActionError(`Setting clipboard failed: ${r.stderr.trim() || `exit ${r.code}`}`);
}
