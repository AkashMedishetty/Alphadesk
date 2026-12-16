import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync, StatementSync } from 'node:sqlite';
import { generateVAPIDKeys, sendNotification } from 'web-push';
import type { ID, Notice } from '../../../shared/protocol.ts';
import type { Config, Logger, Notify } from '../context.ts';
import { errorMessage } from '../util/errors.ts';
import type { SqliteStore } from './store.ts';

export interface VapidKeys {
  publicKey: string;
  privateKey: string;
}

export interface PushSubscriptionJSON {
  endpoint: string;
  expirationTime?: number | null;
  keys: { p256dh: string; auth: string };
}

/** Loads VAPID keys from `<dataDir>/vapid.json`, generating + persisting them on first run. */
export function loadVapidKeys(dataDir: string): VapidKeys {
  if (dataDir === ':memory:') return generateVAPIDKeys();
  const file = join(dataDir, 'vapid.json');
  if (existsSync(file)) {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as Partial<VapidKeys>;
    if (parsed.publicKey && parsed.privateKey) return { publicKey: parsed.publicKey, privateKey: parsed.privateKey };
  }
  const keys = generateVAPIDKeys();
  writeFileSync(file, JSON.stringify(keys), { mode: 0o600 });
  return keys;
}

type Sender = (sub: PushSubscriptionJSON, payload: string, urgent: boolean) => Promise<void>;

export class NotifyService implements Notify {
  readonly vapid: VapidKeys;
  private subject: string;
  private insertSub: StatementSync;
  private listSubs: StatementSync;
  private deleteSub: StatementSync;
  private deleteByDevice: StatementSync;
  /** Overridable for tests. */
  sender: Sender;

  constructor(
    private store: SqliteStore,
    db: DatabaseSync,
    config: Config,
    private log: Logger,
    private now: () => Date = () => new Date(),
  ) {
    this.vapid = loadVapidKeys(config.dataDir);
    this.subject = config.publicUrl.startsWith('https://') ? config.publicUrl : 'mailto:orbit@localhost';
    this.insertSub = db.prepare(
      `INSERT INTO push_subscriptions (endpoint, device_id, data, created_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(endpoint) DO UPDATE SET device_id = excluded.device_id, data = excluded.data`,
    );
    this.listSubs = db.prepare('SELECT endpoint, data FROM push_subscriptions');
    this.deleteSub = db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?');
    this.deleteByDevice = db.prepare('DELETE FROM push_subscriptions WHERE device_id = ?');
    this.sender = async (sub, payload, urgent) => {
      await sendNotification(sub, payload, {
        TTL: 3600,
        urgency: urgent ? 'high' : 'normal',
        vapidDetails: { subject: this.subject, publicKey: this.vapid.publicKey, privateKey: this.vapid.privateKey },
      });
    };
  }

  notice(n: Omit<Notice, 'id' | 'createdAt' | 'read'>): Notice {
    const notice = this.store.put('notices', { ...n, read: false, createdAt: this.now().toISOString() });
    void this.push(notice);
    return notice;
  }

  subscribe(deviceId: ID, sub: PushSubscriptionJSON): void {
    this.insertSub.run(sub.endpoint, deviceId, JSON.stringify(sub), this.now().toISOString());
  }

  unsubscribeDevice(deviceId: ID): void {
    this.deleteByDevice.run(deviceId);
  }

  subscriptionCount(): number {
    return (this.listSubs.all() as unknown[]).length;
  }

  /** Sends a Web Push for the notice to every subscription; prunes gone (404/410) subscriptions. */
  async push(notice: Notice): Promise<void> {
    const rows = this.listSubs.all() as Array<{ endpoint: string; data: string }>;
    if (rows.length === 0) return;
    const payload = JSON.stringify({
      id: notice.id,
      title: notice.title,
      body: notice.body ?? '',
      href: notice.href ?? '/',
      level: notice.level,
    });
    await Promise.all(
      rows.map(async (row) => {
        try {
          await this.sender(JSON.parse(row.data) as PushSubscriptionJSON, payload, notice.level === 'urgent');
        } catch (err) {
          const status = (err as { statusCode?: number }).statusCode;
          if (status === 404 || status === 410) {
            this.deleteSub.run(row.endpoint);
          } else {
            this.log.warn('web push failed', { status, error: errorMessage(err) });
          }
        }
      }),
    );
  }
}
