/**
 * Orbit hub entry point (SPEC "Boot order"):
 * config → store → ctx → integrations → orchestrator → HTTP/WS/static → integrations.start, scheduler, listen.
 */
import { createOrchestrator } from './ai/index.ts';
import { createApp } from './core/main.ts';
import { createIntegrations } from './integrations/index.ts';

await createApp({ createOrchestrator, createIntegrations });
