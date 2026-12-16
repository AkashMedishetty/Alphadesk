import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Command, ID } from '../../shared/protocol.ts';
import type { Config, CreateIntegrations, HubContext, Orchestrator } from '../src/context.ts';
import { createHub, type Hub } from '../src/core/app.ts';
import { createLogger } from '../src/util/log.ts';

export const SECRET = 'test-secret';

export function tempDir(): string {
  return mkdtempSync(join(tmpdir(), 'orbit-hub-test-'));
}

export function testConfig(dataDir: string, extra: Partial<Config> = {}): Config {
  return {
    port: 8801,
    dataDir,
    publicUrl: 'http://localhost:8801',
    timezone: 'Asia/Kolkata',
    model: 'claude-opus-5-5',
    setupSecret: SECRET,
    ...extra,
  };
}

export interface FakeOrchestrator extends Orchestrator {
  runs: Command[];
  cancels: ID[];
  sent: Array<{ sessionId: ID; text: string }>;
  runImpl?: (cmd: Command) => void;
}

export function fakeOrchestratorFactory(holder: { orch?: FakeOrchestrator } = {}) {
  return (ctx: HubContext): Orchestrator => {
    const orch: FakeOrchestrator = {
      runs: [],
      cancels: [],
      sent: [],
      run(cmd) {
        orch.runs.push(cmd);
        orch.runImpl?.(cmd);
      },
      cancel(id) {
        orch.cancels.push(id);
      },
      sessions: {
        async start({ title, goal }) {
          const s = ctx.store.put('sessions', {
            title,
            goal,
            source: 'orbit',
            state: 'running',
            recent: [],
            createdAt: ctx.now().toISOString(),
            updatedAt: ctx.now().toISOString(),
          });
          return s.id;
        },
        async send(sessionId, text) {
          orch.sent.push({ sessionId, text });
        },
        async stop(sessionId) {
          ctx.store.patch('sessions', sessionId, { state: 'stopped' });
        },
      },
      async triage() {},
    };
    holder.orch = orch;
    return orch;
  };
}

export const fakeIntegrations: CreateIntegrations = () => ({
  registry: {},
  routes: async () => {},
  start: async () => {},
  stop: async () => {},
});

export interface TestHub {
  hub: Hub;
  orch: FakeOrchestrator;
  dir: string;
  close(): Promise<void>;
}

export async function makeHub(opts: { now?: () => Date; config?: Partial<Config>; demo?: boolean } = {}): Promise<TestHub> {
  const dir = tempDir();
  const holder: { orch?: FakeOrchestrator } = {};
  const hub = await createHub({
    config: testConfig(dir, opts.config),
    createOrchestrator: fakeOrchestratorFactory(holder),
    createIntegrations: fakeIntegrations,
    log: createLogger('silent'),
    now: opts.now,
    clientDist: join(dir, 'no-client'),
    demo: opts.demo,
  });
  return {
    hub,
    orch: holder.orch!,
    dir,
    async close() {
      await hub.stop();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

/** Bootstraps the owner and returns an auth header for them. */
export async function bootstrapOwner(hub: Hub): Promise<{ token: string; headers: Record<string, string>; userId: ID; deviceId: ID }> {
  const res = await hub.app.inject({
    method: 'POST',
    url: '/api/bootstrap',
    payload: { ownerName: 'Owner', deviceName: 'Lenovo Tab', kind: 'tablet', platform: 'android', setupSecret: SECRET },
  });
  if (res.statusCode !== 200) throw new Error(`bootstrap failed: ${res.statusCode} ${res.body}`);
  const body = res.json() as { deviceToken: string; user: { id: ID }; device: { id: ID } };
  return { token: body.deviceToken, headers: { authorization: `Bearer ${body.deviceToken}` }, userId: body.user.id, deviceId: body.device.id };
}

/** Pairs a new device for an extra user with the given role (via owner APIs). */
export async function addUserDevice(
  hub: Hub,
  ownerHeaders: Record<string, string>,
  role: 'member' | 'viewer',
  kind: 'tablet' | 'helper' = 'tablet',
): Promise<{ headers: Record<string, string>; token: string; deviceId: ID }> {
  const start = hub.auth.startPairing({ name: `${role} device`, kind, platform: 'linux' });
  const done = hub.auth.completePairing({ pairingId: start.pairingId, code: start.code });
  const user = await hub.app.inject({ method: 'POST', url: '/api/users', headers: ownerHeaders, payload: { name: role, role } });
  const userId = (user.json() as { id: ID }).id;
  const patched = await hub.app.inject({ method: 'PATCH', url: `/api/devices/${done.device.id}`, headers: ownerHeaders, payload: { userId } });
  if (patched.statusCode !== 200) throw new Error(`device reassign failed: ${patched.body}`);
  return { headers: { authorization: `Bearer ${done.deviceToken}` }, token: done.deviceToken, deviceId: done.device.id };
}
