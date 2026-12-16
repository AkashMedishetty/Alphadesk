import { ActionError, type Sys } from './sys.ts';

/** Only plain web links may be opened. file:, javascript:, custom schemes etc. are refused. */
export function validateWebUrl(input: unknown): string {
  if (typeof input !== 'string' || !input.trim()) throw new ActionError('"url" is required');
  if (input.length > 8192) throw new ActionError('URL too long');
  let u: URL;
  try {
    u = new URL(input.trim());
  } catch {
    throw new ActionError('Not a valid URL');
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new ActionError(`Only http(s) URLs can be opened (got ${u.protocol})`);
  if (!u.hostname) throw new ActionError('URL has no host');
  // Re-serialise: guarantees no whitespace / control characters reach the opener.
  return u.toString();
}

export async function openUrl(sys: Sys, args: Record<string, unknown>): Promise<{ opened: string }> {
  const url = validateWebUrl(args.url);
  let r;
  if (sys.platform === 'darwin') r = await sys.exec('open', [url]);
  else if (sys.platform === 'win32') {
    // `start` is a cmd.exe builtin (would need a shell); the URL protocol handler does the same without one.
    r = await sys.exec('rundll32.exe', ['url.dll,FileProtocolHandler', url]);
  } else {
    const bin = (await sys.which('xdg-open')) ?? (await sys.which('gio'));
    if (!bin) throw new ActionError('xdg-open not found — install xdg-utils');
    r = await sys.exec(bin, bin.endsWith('gio') ? ['open', url] : [url]);
  }
  if (r.code !== 0) throw new ActionError(`Could not open URL: ${r.stderr.trim() || `exit ${r.code}`}`);
  return { opened: url };
}
