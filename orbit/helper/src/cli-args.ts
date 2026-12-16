/** Tiny argv parser: positional args + --flag value / --flag=value / --bool. */
export interface ParsedArgs {
  _: string[];
  flags: Record<string, string | true>;
}

const BOOLEAN_FLAGS = new Set(['help', 'dry-run', 'yes', 'version']);

export function parseArgs(argv: string[]): ParsedArgs {
  const out: ParsedArgs = { _: [], flags: {} };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--') {
      out._.push(...argv.slice(i + 1));
      break;
    }
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      if (eq > 0) out.flags[a.slice(2, eq)] = a.slice(eq + 1);
      else {
        const key = a.slice(2);
        const next = argv[i + 1];
        if (!BOOLEAN_FLAGS.has(key) && next !== undefined && !next.startsWith('--')) {
          out.flags[key] = next;
          i++;
        } else out.flags[key] = true;
      }
    } else if (a === '-h') out.flags.help = true;
    else out._.push(a);
  }
  return out;
}
