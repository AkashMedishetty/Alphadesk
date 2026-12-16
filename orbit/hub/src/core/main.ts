import type { CreateIntegrations, CreateOrchestrator } from '../context.ts';
import { createLogger, type LogLevel } from '../util/log.ts';
import { createHub, type Hub } from './app.ts';
import { loadConfig } from './config.ts';

/** Process-level boot: env config, demo flag, listen, graceful shutdown on SIGINT/SIGTERM. */
export async function createApp(mods: { createOrchestrator: CreateOrchestrator; createIntegrations: CreateIntegrations }): Promise<Hub> {
  const level = (process.env.ORBIT_LOG_LEVEL as LogLevel | undefined) ?? 'info';
  const log = createLogger(level);
  const { config } = loadConfig(process.env, log);
  const demo = process.env.ORBIT_DEMO === '1' || process.env.ORBIT_DEMO === 'true';

  const hub = await createHub({ config, log, demo, ...mods });
  await hub.start();
  if (!hub.auth.hasUsers()) {
    log.info(`First run: open ${config.publicUrl} on your main device and set it up with the setup secret.`);
  }

  let closing = false;
  const shutdown = async (signal: string) => {
    if (closing) return;
    closing = true;
    log.info(`${signal} received, shutting down`);
    const force = setTimeout(() => process.exit(1), 10_000);
    force.unref();
    try {
      await hub.stop();
    } finally {
      process.exit(0);
    }
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('unhandledRejection', (err) => log.error('unhandled rejection', err));
  return hub;
}
