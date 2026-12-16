/**
 * `npm run seed [-- --force]` — insert demo data into ORBIT_DATA_DIR without starting the server.
 * Uses core services directly (no AI/integrations needed). Running clients pick it up on reconnect.
 */
import type { HubContext } from '../context.ts';
import { createLogger } from '../util/log.ts';
import { ApprovalService } from './approvals.ts';
import { BusImpl } from './bus.ts';
import { loadConfig } from './config.ts';
import { openDb } from './db.ts';
import { HelperBridge } from './helpers.ts';
import { NotifyService } from './notify.ts';
import { Realtime } from './realtime.ts';
import { seedDemo } from './seed.ts';
import { SqliteStore } from './store.ts';

const log = createLogger('info');
const { config } = loadConfig({ ...process.env, NODE_ENV: 'production', ORBIT_SETUP_SECRET: process.env.ORBIT_SETUP_SECRET || 'seed-only' }, log);
const db = openDb(config.dataDir);
const realtime = new Realtime();
const now = () => new Date();
const store = new SqliteStore(db, () => {}, now);
const notify = new NotifyService(store, db, config, log, now);
const approvals = new ApprovalService(store, notify, log, now);
const bus = new BusImpl(store, realtime, db, now);
const helpers = new HelperBridge(store, realtime, log, now);
const ctx: HubContext = { config, store, bus, approvals, notify, helpers, log, now, integrations: {} };

const force = process.argv.includes('--force');
const seeded = seedDemo(ctx, { db, force });
bus.dispose();
db.close();
console.log(seeded ? `Seeded demo data into ${config.dataDir}` : 'Database already has events; nothing seeded (use --force to add anyway).');
