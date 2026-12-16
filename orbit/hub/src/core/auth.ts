import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import type { DatabaseSync, StatementSync } from 'node:sqlite';
import type { Device, DeviceKind, ID, Role, User } from '../../../shared/protocol.ts';
import type { Config, Logger } from '../context.ts';
import { HttpError } from '../util/errors.ts';
import { newId } from '../util/id.ts';
import type { NotifyService } from './notify.ts';
import { RateLimiter } from './ratelimit.ts';
import type { SqliteStore } from './store.ts';

export const DEVICE_KINDS: readonly DeviceKind[] = ['tablet', 'phone', 'desktop', 'helper', 'browser'];
export const PAIRING_TTL_MS = 10 * 60 * 1000;
export const PAIRING_MAX_ATTEMPTS = 5;
/** Pending pairings one client (IP) may hold at once. */
export const PAIRING_MAX_ACTIVE = 3;
/** Pending pairings across all clients (bounds the table; generous so one IP cannot block others). */
export const PAIRING_MAX_ACTIVE_GLOBAL = 50;
const HOUR = 60 * 60 * 1000;
/**
 * Brute-force budget. A 6-digit code with at most PAIRING_FAILS_GLOBAL wrong guesses per hour across
 * every client gives an attacker ~1e-4 per hour, and each attempt also pushes the owner a pairing notice.
 */
export const PAIRING_STARTS_PER_IP = 10; // per hour
export const PAIRING_STARTS_GLOBAL = 60; // per hour
export const PAIRING_FAILS_PER_IP = 10; // per hour
export const PAIRING_FAILS_GLOBAL = 100; // per hour
export const BOOTSTRAP_FAILS_PER_IP = 10; // per hour
export const BOOTSTRAP_FAILS_GLOBAL = 50; // per hour
export const WS_TICKET_TTL_MS = 60_000;
const LAST_SEEN_THROTTLE_MS = 60_000;
const GLOBAL = '*';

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

interface LimitPair {
  ip: RateLimiter;
  all: RateLimiter;
}

const toUser = (r: UserRow): User => ({ id: r.id, name: r.name, role: r.role, createdAt: r.created_at });

export class AuthService {
  private q: Record<string, StatementSync>;
  /** pairingId → client IP that started it (for the per-IP pending cap). */
  private pairingIp = new Map<ID, string>();
  /** sha256(ticket) → one-time WebSocket ticket. */
  private wsTickets = new Map<string, { deviceId: ID; expires: number }>();
  private limits: Record<'starts' | 'pairFails' | 'bootFails', LimitPair>;

  constructor(
    private db: DatabaseSync,
    private store: SqliteStore,
    private notify: Pick<NotifyService, 'notice' | 'noticeTo'>,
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
      pairingIds: db.prepare('SELECT id FROM pairings'),
      deviceHasToken: db.prepare('SELECT 1 AS x FROM device_tokens WHERE device_id = ? LIMIT 1'),
    };
    const clock = () => this.now().getTime();
    const pair = (perIp: number, global: number) => ({ ip: new RateLimiter(perIp, HOUR, clock), all: new RateLimiter(global, HOUR, clock) });
    this.limits = {
      starts: pair(PAIRING_STARTS_PER_IP, PAIRING_STARTS_GLOBAL),
      pairFails: pair(PAIRING_FAILS_PER_IP, PAIRING_FAILS_GLOBAL),
      bootFails: pair(BOOTSTRAP_FAILS_PER_IP, BOOTSTRAP_FAILS_GLOBAL),
    };
  }

  private within(l: LimitPair, ip: string): boolean {
    return l.ip.allowed(ip) && l.all.allowed(GLOBAL);
  }

  private bump(l: LimitPair, ip: string): void {
    l.ip.hit(ip);
    l.all.hit(GLOBAL);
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
  bootstrap(input: { ownerName: string; deviceName: string; kind: DeviceKind; platform: string; setupSecret: string }, ip = 'local'): IssuedDevice {
    if (this.hasUsers()) throw new HttpError(409, 'Orbit is already set up; pair this device instead');
    if (!this.within(this.limits.bootFails, ip)) throw new HttpError(429, 'Too many wrong setup secrets; try again later');
    if (!safeEqual(input.setupSecret, this.config.setupSecret)) {
      this.bump(this.limits.bootFails, ip);
      throw new HttpError(403, 'Wrong setup secret');
    }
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

  /** Devices whose user is an owner: the only ones that may see pairing codes. */
  private ownerDeviceIds(): ID[] {
    const owners = new Set(this.listUsers().filter((u) => u.role === 'owner').map((u) => u.id));
    return this.store.list('devices').filter((d) => owners.has(d.userId)).map((d) => d.id);
  }

  /**
   * New device asks to join. The code is deliberately NOT returned to the requesting device and NOT
   * broadcast: it goes only to owner devices (targeted notice + push) and the hub console. Typing it
   * in proves an owner approved this pairing. `code` is returned for the hub process itself (tests,
   * console) — routes must not send it.
   */
  startPairing(input: { name: string; kind: DeviceKind; platform: string }, ip = 'local'): { pairingId: ID; code: string; expiresAt: string } {
    if (!this.hasUsers()) throw new HttpError(409, 'Orbit is not set up yet; bootstrap first');
    const now = this.now();
    this.q.purgePairings.run(now.toISOString());
    const live = new Set((this.q.pairingIds.all() as Array<{ id: string }>).map((r) => r.id));
    for (const id of this.pairingIp.keys()) if (!live.has(id)) this.pairingIp.delete(id);
    const mine = [...this.pairingIp.values()].filter((v) => v === ip).length;
    if (mine >= PAIRING_MAX_ACTIVE || live.size >= PAIRING_MAX_ACTIVE_GLOBAL) {
      throw new HttpError(429, 'Too many pending pairings; try again in a few minutes');
    }
    if (!this.within(this.limits.starts, ip)) throw new HttpError(429, 'Too many pairing requests; try again later');
    this.bump(this.limits.starts, ip);
    const pairingId = newId();
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const expiresAt = new Date(now.getTime() + PAIRING_TTL_MS).toISOString();
    this.q.insertPairing.run(pairingId, code, input.name, input.kind, input.platform, now.toISOString(), expiresAt);
    this.pairingIp.set(pairingId, ip);
    const pretty = `${code.slice(0, 3)} ${code.slice(3)}`;
    // Printed on the hub console so a headless first pairing is possible.
    console.log(`[orbit] pairing code for "${input.name}" (${input.platform}): ${pretty} — valid 10 min`);
    this.notify.noticeTo(this.ownerDeviceIds(), {
      level: 'urgent',
      title: `Pairing code: ${pretty}`,
      body: `"${input.name}" (${input.kind}, ${input.platform}) wants to join Orbit as you. Enter this code on that device only if you started it. Expires in 10 minutes.`,
      href: '/devices',
    });
    return { pairingId, code, expiresAt };
  }

  completePairing(input: { pairingId: ID; code: string }, ip = 'local'): IssuedDevice {
    const now = this.now();
    if (!this.within(this.limits.pairFails, ip)) throw new HttpError(429, 'Too many wrong codes; try again later');
    const row = this.q.getPairing.get(input.pairingId) as PairingRow | undefined;
    if (!row || row.expires_at <= now.toISOString()) {
      if (row) this.q.deletePairing.run(row.id);
      this.bump(this.limits.pairFails, ip);
      throw new HttpError(404, 'Pairing expired or not found; start again');
    }
    const code = input.code.replace(/\D/g, '');
    if (!safeEqual(code, row.code)) {
      this.bump(this.limits.pairFails, ip);
      this.q.bumpPairing.run(row.id);
      if (row.attempts + 1 >= PAIRING_MAX_ATTEMPTS) {
        this.q.deletePairing.run(row.id);
        this.pairingIp.delete(row.id);
        throw new HttpError(403, 'Too many wrong codes; start pairing again');
      }
      throw new HttpError(403, 'Wrong code');
    }
    this.q.deletePairing.run(row.id);
    this.pairingIp.delete(row.id);
    const ownerRow = this.q.firstOwner.get() as UserRow | undefined;
    if (!ownerRow) throw new HttpError(409, 'No owner exists');
    const user = toUser(ownerRow);
    const device = this.createDevice(user.id, row.name, row.kind, row.platform);
    const deviceToken = this.issueToken(device.id);
    this.notify.notice({ level: 'success', title: `Paired ${device.name}`, href: '/devices' });
    return { deviceToken, device, user };
  }

  /** Short-lived one-time ticket for opening the WebSocket, so device tokens never travel in URLs. */
  issueWsTicket(deviceId: ID): { ticket: string; expiresAt: string } {
    const nowMs = this.now().getTime();
    for (const [k, v] of this.wsTickets) if (v.expires <= nowMs) this.wsTickets.delete(k);
    const ticket = randomBytes(24).toString('base64url');
    const expires = nowMs + WS_TICKET_TTL_MS;
    this.wsTickets.set(hashToken(ticket), { deviceId, expires });
    return { ticket, expiresAt: new Date(expires).toISOString() };
  }

  /** Redeems (and burns) a WebSocket ticket. */
  redeemWsTicket(ticket: string | undefined): AuthInfo | undefined {
    if (!ticket) return undefined;
    const key = hashToken(ticket);
    const t = this.wsTickets.get(key);
    if (!t) return undefined;
    this.wsTickets.delete(key);
    if (t.expires <= this.now().getTime()) return undefined;
    // the device must still hold a token (not revoked since the ticket was issued)
    const device = this.store.get('devices', t.deviceId);
    if (!device || !this.hasToken(device.id)) return undefined;
    const user = this.getUser(device.userId);
    return user ? { user, device } : undefined;
  }

  private hasToken(deviceId: ID): boolean {
    return this.q.deviceHasToken.get(deviceId) !== undefined;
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
    for (const [k, v] of this.wsTickets) if (v.deviceId === deviceId) this.wsTickets.delete(k);
    return this.store.remove('devices', deviceId);
  }
}
