/**
 * Whole-hub wiring (SPEC boot order) with the REAL ai and integrations modules:
 * inbound WhatsApp webhook → stored → integ.onInbound → orchestrator.triage (mock AI) → triage label + draft approval.
 */
import { rmSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { createOrchestrator } from '../src/ai/index.ts';
import { createHub, type Hub } from '../src/core/app.ts';
import { createIntegrations } from '../src/integrations/index.ts';
import { createLogger } from '../src/util/log.ts';
import { tempDir, testConfig } from './helpers.ts';

let hub: Hub | undefined;
let dir: string | undefined;

afterEach(async () => {
  await hub?.stop();
  hub = undefined;
  if (dir) rmSync(dir, { recursive: true, force: true });
});

async function until<T>(fn: () => T | undefined, ms = 3000): Promise<T | undefined> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 20));
  }
  return fn();
}

describe('hub wiring with real ai + integrations', () => {
  it('triages inbound WhatsApp messages via integ.onInbound', async () => {
    dir = tempDir();
    const config = testConfig(dir, {
      whatsapp: { token: 'tok', phoneNumberId: 'PNID', verifyToken: 'verify', allowUnsigned: true },
    });
    hub = await createHub({ config, createOrchestrator, createIntegrations, log: createLogger('error'), demo: true });
    const vendor = hub.store.put('vendors', {
      name: 'Rose & Petal Florists',
      category: 'florist',
      phone: '+919800000001',
      updatedAt: new Date().toISOString(),
    });

    const res = await hub.app.inject({
      method: 'POST',
      url: '/webhooks/whatsapp',
      payload: {
        object: 'whatsapp_business_account',
        entry: [
          {
            id: 'WABA',
            changes: [
              {
                field: 'messages',
                value: {
                  messaging_product: 'whatsapp',
                  metadata: { display_phone_number: '15550001111', phone_number_id: 'PNID' },
                  contacts: [{ profile: { name: 'Rose' }, wa_id: '919800000001' }],
                  messages: [
                    {
                      from: '919800000001',
                      id: 'wamid.TEST1',
                      timestamp: String(Math.floor(Date.now() / 1000)),
                      type: 'text',
                      text: { body: 'URGENT: the truck broke down, garlands will be 2 hours late. Can you confirm?' },
                    },
                  ],
                },
              },
            ],
          },
        ],
      },
    });
    expect(res.statusCode).toBe(200);

    const msg = await until(() => hub!.store.list('inbox').find((m) => m.externalId === 'wamid.TEST1' && m.triage));
    expect(msg, 'inbound message stored and triaged').toBeDefined();
    expect(msg!.direction).toBe('in');
    expect(msg!.vendorId).toBe(vendor.id);
    expect(['urgent', 'needs-reply']).toContain(msg!.triage);
  });

  it('registers executors for every outward-facing approval kind', async () => {
    dir = tempDir();
    hub = await createHub({ config: testConfig(dir), createOrchestrator, createIntegrations, log: createLogger('error') });
    for (const k of ['send_whatsapp', 'send_email', 'create_calendar_event', 'run_on_device', 'agent_session', 'delete'] as const) {
      expect(hub.approvals.hasExecutor(k), k).toBe(true);
    }
  });
});
