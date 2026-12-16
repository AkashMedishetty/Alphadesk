import { z } from 'zod';
import { HttpError } from '../util/errors.ts';
import { isValidDate } from '../util/time.ts';

export const isoDate = z
  .string()
  .refine(isValidDate, 'must be an ISO-8601 date')
  .transform((s) => new Date(s).toISOString());

export const idSchema = z.string().regex(/^[0-9A-Za-z_-]{1,64}$/, 'invalid id');
const line = (max: number) => z.string().trim().min(1).max(max);
const opt = (max: number) => z.string().max(max).optional();

export const deviceKind = z.enum(['tablet', 'phone', 'desktop', 'helper', 'browser']);
export const role = z.enum(['owner', 'member', 'viewer']);
export const helperAction = z.enum(['notify', 'clipboard.set', 'clipboard.get', 'open_url', 'run', 'remote_desktop', 'status']);

export const bootstrapBody = z.object({
  ownerName: line(80),
  deviceName: line(80),
  kind: deviceKind,
  platform: line(40),
  setupSecret: z.string().min(1).max(200),
});

export const pairStartBody = z.object({ name: line(80), kind: deviceKind, platform: line(40) });
export const pairCompleteBody = z.object({ pairingId: idSchema, code: z.string().min(4).max(12) });

export const commandBody = z.object({ text: line(4000) });
export const decideBody = z.object({ decision: z.enum(['approve', 'reject']), editedText: z.string().max(20_000).optional() });
export const sessionBody = z.object({ title: line(200), goal: line(20_000), autoApprove: z.boolean().optional() });
export const sessionMessageBody = z.object({ text: line(20_000) });
export const sessionLogQuery = z.object({ after: isoDate.optional(), limit: z.coerce.number().int().min(1).max(5000).optional() });
export const deviceActionBody = z.object({ action: helperAction, args: z.record(z.string(), z.unknown()).default({}) });
export const devicePatchBody = z.object({ name: line(80).optional(), userId: idSchema.optional() });
export const userBody = z.object({ name: line(80), role });
export const userPatchBody = z.object({ name: line(80).optional(), role: role.optional() });
export const clipboardBody = z.object({ text: z.string().max(100_000), deviceId: idSchema.optional() });
export const pushSubscribeBody = z.object({
  endpoint: z.string().url().max(2000),
  expirationTime: z.number().nullable().optional(),
  keys: z.object({ p256dh: z.string().min(1).max(500), auth: z.string().min(1).max(500) }),
});
export const inboxPatchBody = z.object({
  read: z.boolean().optional(),
  eventId: idSchema.optional(),
  vendorId: idSchema.optional(),
  triage: z.enum(['urgent', 'needs-reply', 'fyi']).optional(),
});
export const listQuery = z.object({ limit: z.coerce.number().int().min(1).max(5000).optional() });

/** Create schemas for the REST-writable collections. PATCH uses `.partial()` of these. */
export const collectionSchemas = {
  events: z.object({
    id: idSchema.optional(),
    title: line(200),
    client: z.string().trim().max(200),
    venue: opt(300),
    startsAt: isoDate,
    endsAt: isoDate.optional(),
    status: z.enum(['lead', 'planning', 'confirmed', 'live', 'wrap', 'done', 'cancelled']),
    budget: z.number().nonnegative().optional(),
    currency: z.string().trim().min(1).max(8).optional(),
    notes: opt(20_000),
    vendorIds: z.array(idSchema).max(500).optional(),
    issues: z.array(z.string().max(300)).max(100).optional(),
  }),
  vendors: z.object({
    id: idSchema.optional(),
    name: line(200),
    category: line(60),
    phone: z
      .string()
      .regex(/^\+?[0-9 ()-]{6,24}$/, 'phone must be digits, ideally E.164 like +919876543210')
      .transform((s) => s.replace(/[ ()-]/g, ''))
      .optional(),
    email: z.string().email().max(200).optional(),
    notes: opt(10_000),
    rating: z.number().min(1).max(5).optional(),
  }),
  runsheet: z.object({
    id: idSchema.optional(),
    eventId: idSchema,
    at: isoDate,
    durationMin: z.number().int().min(0).max(24 * 60).optional(),
    title: line(200),
    owner: opt(120),
    vendorId: idSchema.optional(),
    done: z.boolean().optional(),
    delayedMin: z.number().int().min(-600).max(24 * 60).optional(),
  }),
  reminders: z.object({
    id: idSchema.optional(),
    text: line(500),
    dueAt: isoDate,
    repeat: z.enum(['daily', 'weekdays', 'weekly', 'monthly']).optional(),
    eventId: idSchema.optional(),
    done: z.boolean().optional(),
  }),
  notices: z.object({
    id: idSchema.optional(),
    level: z.enum(['info', 'success', 'warn', 'urgent']),
    title: line(200),
    body: opt(2000),
    href: opt(300),
    read: z.boolean().optional(),
  }),
} as const;

export type WritableCollection = keyof typeof collectionSchemas;
export const WRITABLE: readonly WritableCollection[] = Object.keys(collectionSchemas) as WritableCollection[];
export const isWritable = (c: string): c is WritableCollection => (WRITABLE as readonly string[]).includes(c);

function describe(err: z.ZodError): string {
  return err.issues
    .slice(0, 3)
    .map((i) => (i.path.length ? `${i.path.join('.')}: ${i.message}` : i.message))
    .join('; ');
}

/** Parses or throws HttpError(400). */
export function parse<T extends z.ZodType>(schema: T, data: unknown): z.output<T> {
  const res = schema.safeParse(data ?? {});
  if (!res.success) throw new HttpError(400, describe(res.error));
  return res.data;
}

/**
 * Parses a PATCH body against `schema.partial()`. `null` on an optional field means "clear it"
 * and is returned as an explicit `undefined` key (which the store drops).
 */
export function parsePatch<T extends z.ZodObject>(schema: T, data: unknown): Record<string, unknown> {
  const body = (data && typeof data === 'object' ? { ...(data as Record<string, unknown>) } : {}) as Record<string, unknown>;
  delete body.id;
  const cleared: string[] = [];
  for (const [k, v] of Object.entries(body)) {
    if (v !== null) continue;
    const field = (schema.shape as Record<string, z.ZodType>)[k];
    if (!field || !field.safeParse(undefined).success) throw new HttpError(400, `${k}: cannot be cleared`);
    cleared.push(k);
    delete body[k];
  }
  const parsed = parse(schema.partial(), body) as Record<string, unknown>;
  for (const k of Object.keys(parsed)) if (parsed[k] === undefined) delete parsed[k];
  for (const k of cleared) parsed[k] = undefined;
  return parsed;
}
