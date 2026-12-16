/**
 * orbit-helper — connects this computer to your Orbit hub.
 *   orbit-helper pair --hub https://orbit.example.com --name "Akash's MacBook" [--code 123456]
 *   orbit-helper run
 *   orbit-helper status
 *   orbit-helper config [set <key> <value>]
 *   orbit-helper install-service [--dry-run] | uninstall-service
 */
import os from 'node:os';
import { createInterface } from 'node:readline/promises';
import { realSys } from './actions/index.ts';
import { collectStatus } from './actions/status.ts';
import { parseArgs } from './cli-args.ts';
import { HelperClient } from './client.ts';
import { coerceSetting, ConfigError, configPath, loadConfig, redact, saveConfig, SETTABLE_KEYS, type SettableKey } from './config.ts';
import { realExec } from './exec.ts';
import { pair, PairError } from './pair.ts';
import { installService, uninstallService } from './service.ts';
import { HELPER_VERSION } from './version.ts';

const HELP = `orbit-helper ${HELPER_VERSION} — connects this computer to your Orbit hub

Usage:
  orbit-helper pair --hub <https://hub> --name <device name> [--code <6 digits>]
  orbit-helper run                       connect and serve requests (foreground)
  orbit-helper status                    print what this helper reports
  orbit-helper config                    show config (token redacted) and its path
  orbit-helper config set <key> <value>  keys: ${SETTABLE_KEYS.join(', ')}
  orbit-helper install-service [--dry-run]   start at login (launchd / Task Scheduler / systemd --user)
  orbit-helper uninstall-service

Config: ${configPath()}`;

async function main(argv: string[]): Promise<number> {
  const args = parseArgs(argv);
  const cmd = args._[0];
  if (args.flags.version) {
    console.log(HELPER_VERSION);
    return 0;
  }
  if (!cmd || args.flags.help || cmd === 'help') {
    console.log(HELP);
    return cmd || args.flags.help ? 0 : 1;
  }
  const file = configPath();

  switch (cmd) {
    case 'pair': {
      const hub = typeof args.flags.hub === 'string' ? args.flags.hub : process.env.ORBIT_HUB_URL;
      const name = typeof args.flags.name === 'string' ? args.flags.name : `${os.hostname()}`;
      if (!hub) throw new ConfigError('--hub is required, e.g. orbit-helper pair --hub https://orbit.example.com --name "My Mac"');
      const preset = typeof args.flags.code === 'string' ? args.flags.code : undefined;
      let rl: ReturnType<typeof createInterface> | undefined;
      let used = false;
      try {
        await pair({
          hubUrl: hub,
          name,
          configFile: file,
          prompt: async (q) => {
            if (preset && !used) {
              used = true;
              return preset;
            }
            if (!process.stdin.isTTY && preset) return '';
            rl ??= createInterface({ input: process.stdin, output: process.stdout });
            return rl.question(q).catch(() => '');
          },
        });
      } finally {
        rl?.close();
      }
      return 0;
    }
    case 'run': {
      const cfg = await loadConfig(file);
      const client = new HelperClient({ cfg });
      if (cfg.allowRun) console.log(`Remote commands: ENABLED (${cfg.runShell ? 'shell allowed' : 'no shell'}${cfg.allowedCommands.length ? `; only ${cfg.allowedCommands.join(', ')}` : ''}). Each one still needs approval in Orbit.`);
      let stopping = false;
      const shutdown = (sig: string) => {
        if (stopping) process.exit(1); // second Ctrl-C: force
        stopping = true;
        console.log(`\n${sig}: shutting down…`);
        void client.stop().then(() => process.exit(0));
      };
      process.on('SIGINT', () => shutdown('SIGINT'));
      process.on('SIGTERM', () => shutdown('SIGTERM'));
      if (process.platform !== 'win32') process.on('SIGHUP', () => shutdown('SIGHUP'));
      client.start();
      await new Promise<never>(() => undefined); // run until signalled
      return 0;
    }
    case 'status': {
      const cfg = await loadConfig(file).catch(() => undefined);
      const status = await collectStatus(realSys(), { reportFrontApp: cfg?.reportFrontApp ?? false, version: HELPER_VERSION });
      console.log(JSON.stringify(status, null, 2));
      return 0;
    }
    case 'config': {
      const cfg = await loadConfig(file);
      if (args._[1] === 'set') {
        const key = args._[2] as SettableKey;
        const value = args._[3];
        if (!SETTABLE_KEYS.includes(key) || value === undefined) throw new ConfigError(`Usage: orbit-helper config set <${SETTABLE_KEYS.join('|')}> <value>`);
        const next = { ...cfg, [key]: coerceSetting(key, value) };
        await saveConfig(next, file);
        console.log(`${key} = ${JSON.stringify(next[key])}  (restart the helper to apply)`);
        return 0;
      }
      console.log(`# ${file}`);
      console.log(JSON.stringify(redact(cfg), null, 2));
      return 0;
    }
    case 'install-service':
      await installService(realExec, { dryRun: args.flags['dry-run'] === true });
      return 0;
    case 'uninstall-service':
      await uninstallService(realExec);
      return 0;
    default:
      console.error(`Unknown command "${cmd}"\n\n${HELP}`);
      return 1;
  }
}

main(process.argv.slice(2)).then(
  (code) => {
    if (code !== 0) process.exitCode = code;
  },
  (err: unknown) => {
    if (err instanceof ConfigError || err instanceof PairError) console.error(err.message);
    else console.error(err instanceof Error ? err.stack ?? err.message : String(err));
    process.exitCode = 1;
  },
);
