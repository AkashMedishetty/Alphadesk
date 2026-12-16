import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import type { DatabaseSync, StatementSync } from 'node:sqlite';
import type { Device, DeviceKind, ID, Role, User } from '../../../shared/protocol.ts';
import type { Config, Logger, Notify } from '../context.ts';
import { HttpError } from '../util/errors.ts';
import { newId } from '../util/id.ts';
import type { SqliteStore } from './store.ts';

export const DEVICE_KINDS: readonly DeviceKind[] = ['tablet', 'phone', 'desktop', 'helper', 'browser'];
export const PAIRING_TTL_MS = 10 * 60 * 1000;
export const PAIRING_MAX_ATTEMPTS = 5;
export const PAIRING_MAX_ACTIVE = 5;
const LAST_SEEN_THROTTLE_MS = 60_000;

export interface AuthInfo {
  user: User;
  device: Device;
}

export interface IssuedDevice {
  deviceToken: string;
  device: Device;
  user: User;
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

interface UserRow {
  id: string;
  name: string;
  role: Role;
  created_at: string;
}
interface PairingRow {
  id: string;
  code: string;
  name: string;
  kind: DeviceKind;
  platform: string;
  attempts: number;
  created_at: string;
  expires_at: string;
}

const toUser = (r: UserRow): User => ({ id: r.id, name: r.name, role: r.role, createdAt: r.created_at });

export class AuthService {
  private q: Record<string, StatementSync>;

  constructor(
    private db: DatabaseSync,
    private store: SqliteStore,
    private notify: Notify,
    private config: Config,
    private log: Logger,
    private now: () => Date = () => new Date(),
  ) {
    this.q = {
      countUsers: db.prepare('SELECT COUNT(*) AS n FROM users'),
      insertUser: db.prepare('INSERT INTO users (id, name, role, created_at) VALUES (?, ?, ?, ?)'),
      getUser: db.prepare('SELECT * FROM users WHERE id = ?'),
      listUsers: db.prepare('SELECT * FROM users ORDER BY created_at, id'),
      firstOwner: db.prepare("SELECT * FROM users WHERE role = 'owner' ORDER BY created_at, id LIMIT 1"),
      updateUser: db.prepare('UPDATE users SET name = ?, role = ? WHERE id = ?'),
      insertToken: db.prepare('INSERT INTO device_tokens (token_hash, device_id, created_at) VALUES (?, ?, ?)'),
      tokenDevice: db.prepare('SELECT device_id FROM device_tokens WHERE token_hash = ?'),
      deleteTokens: db.prepare('DELETE FROM device_tokens WHERE device_id = ?'),
      insertPairing: db.prepare(
        'INSERT INTO pairings (id, code, name, kind, platform, attempts, created_at, expires_at) VALUES (?, ?, ?, ?, ?, 0, ?, ?)',
      ),
      getPairing: db.prepare('SELECT * FROM pairings WHERE id = ?'),
      bumpPairing: db.prepare('UPDATE pairings SET attempts = attempts + 1 WHERE id = ?'),
      deletePairing: db.prepare('DELETE FROM pairings WHERE id = ?'),
      purgePairings: db.prepare('DELETE FROM pairings WHERE expires_at <= ?'),
      countPairings: db.prepare('SELECT COUNT(*) AS n FROM pairings'),
    };
  }

  hasUsers(): boolean {
    return Number((this.q.countUsers.get() as { n: number }).n) > 0;
  }

  getUser(id: ID): User | undefined {
    const row = this.q.getUser.get(id) as UserRow | undefined;
    return row ? toUser(row) : undefined;
  }

  listUsers(): User[] {
    return (this.q.listUsers.all() as unknown as UserRow[]).map(toUser);
  }

  createUser(name: string, role: Role): User {
    const user: User = { id: newId(), name, role, createdAt: this.now().toISOString() };
    this.q.insertUser.run(user.id, user.name, user.role, user.createdAt);
    return user;
  }

  updateUser(id: ID, patch: { name?: string; role?: Role }): User {
    const user = this.getUser(id);
    if (!user) throw new HttpError(404, 'User not found');
    const role = patch.role ?? user.role;
    if (user.role === 'owner' && role !== 'owner') {
      const owners = this.listUsers().filter((u) => u.role === 'owner');
      if (owners.length <= 1) throw new HttpError(409, 'Cannot demote the last owner');
    }
    this.q.updateUser.run(patch.name ?? user.name, role, id);
    return this.getUser(id)!;
  }

  private issueToken(deviceId: ID): string {
    const token = randomBytes(32).toString('base64url');
    this.q.insertToken.run(hashToken(token), deviceId, this.now().toISOString());
    return token;
  }

  private createDevice(userId: ID, name: string, kind: DeviceKind, platform: string): Device {
    return this.store.put('devices', {
      userId,
      name,
      kind,
      platform,
      online: false,
      lastSeenAt: this.now().toISOString(),
      capabilities: [],
    });
  }

  /** First-run: creates the owner and their first device. Only allowed while no users exist. */
  bootstrap(input: { ownerName: string; deviceName: string; kind: DeviceKind; platform: string; setupSecret: string }): IssuedDevice {
    if (this.hasUsers()) throw new HttpError(409, 'Orbit is already set up; pair this device instead');
    if (!safeEqual(input.setupSecret, this.config.setupSecret)) throw new HttpError(403, 'Wrong setup secret');
    const user = this.createUser(input.ownerName, 'owner');
    this.adoptOrphans(user.id);
    const device = this.createDevice(user.id, input.deviceName, input.kind, input.platform);
    const deviceToken = this.issueToken(device.id);
    this.log.info(`bootstrap: owner "${user.name}" created with device "${device.name}"`);
    return { deviceToken, device, user };
  }

  /** Demo/seed data created before bootstrap references no real user; hand it to the first owner. */
  private adoptOrphans(userId: ID): void {
    const known = new Set(this.listUsers().map((u) => u.id));
    for (const r of this.store.list('reminders')) if (!known.has(r.userId)) this.store.patch('reminders', r.id, { userId });
    for (const d of this.store.list('devices')) if (!known.has(d.userId)) this.store.patch('devices', d.id, { userId });
    for (const c of this.store.list('commands')) if (!known.has(c.userId)) this.store.patch('commands', c.id, { userId });
  }

  /** New device asks to join. The code is shown on paired devices (urgent notice) and the hub console. */
  /**
   * The code is deliberately NOT returned to the requesting device: knowing it proves that someone
   * with an already-paired device (or hub console access) approved this pairing.
   * `code` is returned separately for the hub process itself (tests, console) — routes must not send it.
   */
  startPairing(input: { name: string; kind: DeviceKind; platform: string }): { pairingId: ID; code: string; expiresAt: string } {
    if (!this.hasUsers()) throw new HttpError(409, 'Orbit is not set up yet; bootstrap first');
    const now = this.now();
    this.q.purgePairings.run(now.toISOString());
    if (Number((this.q.countPairings.get() as { n: number }).n) >= PAIRING_MAX_ACTIVE) {
      throw new HttpError(429, 'Too many pending pairings; try again in a few minutes');
    }
    const pairingId = newId();
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const expiresAt = new Date(now.getTime() + PAIRING_TTL_MS).toISOString();
    this.q.insertPairing.run(pairingId, code, input.name, input.kind, input.platform, now.toISOString(), expiresAt);
    const pretty = `${code.slice(0, 3)} ${code.slice(3)}`;
    // Printed on the hub console so a headless first pairing is possible.
    console.log(`[orbit] pairing code for "${input.name}" (${input.platform}): ${pretty} — valid 10 min`);
    this.notify.notice({
      level: 'urgent',
      title: `Pairing code: ${pretty}`,
      body: `"${input.name}" (${input.kind}, ${input.platform}) wants to join Orbit. Enter this code on that device only if you started it. Expires in 10 minutes.`,
      href: '/devices',
    });
    return { pairingId, code, expiresAt };
  }

  completePairing(input: { pairingId: ID; code: string }): IssuedDevice {
    const now = this.now();
    const row = this.q.getPairing.get(input.pairingId) as PairingRow | undefined;
    if (!row || row.expires_at <= now.toISOString()) {
      if (row) this.q.deletePairing.run(row.id);
      throw new HttpError(404, 'Pairing expired or not found; start again');
    }
    const code = input.code.replace(/\D/g, '');
    if (!safeEqual(code, row.code)) {
      this.q.bumpPairing.run(row.id);
      if (row.attempts + 1 >= PAIRING_MAX_ATTEMPTS) {
        this.q.deletePairing.run(row.id);
        throw new HttpError(403, 'Too many wrong codes; start pairing again');
      }
      throw new HttpError(403, 'Wrong code');
    }
    this.q.deletePairing.run(row.id);
    const ownerRow = this.q.firstOwner.get() as UserRow | undefined;
    if (!ownerRow) throw new HttpError(409, 'No owner exists');
    const user = toUser(ownerRow);
    const device = this.createDevice(user.id, row.name, row.kind, row.platform);
    const deviceToken = this.issueToken(device.id);
    this.notify.notice({ level: 'success', title: `Paired ${device.name}`, href: '/devices' });
    return { deviceToken, device, user };
  }

  authenticate(token: string | undefined): AuthInfo | undefined {
    if (!token) return undefined;
    const row = this.q.tokenDevice.get(hashToken(token)) as { device_id: string } | undefined;
    if (!row) return undefined;
    let device = this.store.get('devices', row.device_id);
    if (!device) return undefined;
    const user = this.getUser(device.userId);
    if (!user) return undefined;
    const now = this.now();
    if (now.getTime() - Date.parse(device.lastSeenAt) > LAST_SEEN_THROTTLE_MS) {
      device = this.store.patch('devices', device.id, { lastSeenAt: now.toISOString() }) ?? device;
    }
    return { user, device };
  }

  /** Revokes every token of a device (and removes the device record). */
  revokeDevice(deviceId: ID): boolean {
    this.q.deleteTokens.run(deviceId);
    return this.store.remove('devices', deviceId);
  }
}
