/** REST API routes (see README "API"). */
import { badgesPerSheet, type ColumnMapping, encodePng, guessMapping, mapRows, parseCsv } from '@orbit/badge-core';
import { type AttendeeRecord, cleanInput, normaliseCode, toCoreAttendee } from './attendees.ts';
import type { AuthInfo } from './auth.ts';
import { VERSION } from './config.ts';
import { HANDLED, HttpError, Reply, type RequestCtx, requireString, type Router } from './http.ts';
import { cupsOptions, NAMED_PAGE_SIZES, SYNTHETIC_PAPER_GUIDANCE, validateDriverOptions } from './media.ts';
import { CupsBackend, cupsSetup } from './printers/cups.ts';
import { customLimitsMm, loadPantumDriver, usbDirectPageSizes } from './printers/usb-direct.ts';
import type { PrinterRecord } from './printers/registry.ts';
import { decodeLogo, renderJob } from './render.ts';
import type { Station } from './station.ts';
import { clampInt, contentCode, randomToken } from './util.ts';

type Ctx = RequestCtx<AuthInfo>;

const FIELDS = ['code', 'first', 'last', 'fullName', 'company', 'title', 'category', 'email', 'phone'] as const;

function publicPrinter(p: PrinterRecord) {
  return {
    id: p.id,
    name: p.name,
    backend: p.backend,
    queue: p.queue,
    uri: p.uri,
    isDefault: p.isDefault,
    status: p.status,
    device: p.device,
    formats: p.formats,
    resolutions: p.resolutions,
    hasDriverOptions: p.driverOptions.length > 0,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
  };
}

function boolParam(v: string | null): boolean | undefined {
  if (v === null || v === '') return undefined;
  return v === '1' || v === 'true' || v === 'yes';
}

export function registerRoutes(r: Router<AuthInfo>, st: Station): void {
  const { attendees, queue, printers, profiles, templates, settings, auth, bus, service, webhooks, sync } = st;
  const kiosk = { access: 'kiosk' as const };
  const staff = { access: 'staff' as const };
  const apikey = { access: 'apikey' as const };
  const pub = { access: 'public' as const };

  const statePayload = (ctx: Ctx) => {
    const p = printers.list();
    return {
      station: { name: settings.get('stationName'), version: VERSION, uptimeS: Math.round((Date.now() - st.startedAt) / 1000), serverTime: new Date().toISOString() },
      role: ctx.auth.role,
      event: { name: settings.get('eventName'), date: settings.get('eventDate'), venue: settings.get('venue') },
      config: {
        defaultTemplate: settings.get('defaultTemplate'),
        defaultProfileId: settings.get('defaultProfileId'),
        autoPrintOnCheckin: settings.get('autoPrintOnCheckin'),
        kioskWalkup: settings.get('kioskWalkup'),
        renderDpi: settings.get('renderDpi'),
        hasLogo: !!settings.get('logoPng'),
      },
      stats: queue.statsSnapshot(),
      printers: p.map(publicPrinter),
      defaultPrinterId: p.find((x) => x.isDefault)?.id ?? p[0]?.id ?? null,
      templates: templates.list(),
      categories: attendees.index.categories(),
      hub: { configured: !!st.hubLink, connected: st.hubLink?.connected ?? false },
      sync: sync.status(),
    };
  };

  // ---- health & auth ----------------------------------------------------------------------

  r.get('/api/health', pub, () => ({ ok: true, name: settings.get('stationName'), version: VERSION, uptimeS: Math.round((Date.now() - st.startedAt) / 1000) }));

  r.post('/api/auth/pin', pub, async (ctx) => {
    const body = await ctx.json<{ pin?: unknown; kiosk?: unknown; name?: unknown }>();
    auth.verifyPinThrottled(body.pin, ctx.ip);
    const role = body.kiosk === true ? 'kiosk' : 'staff';
    const s = auth.createSession(role, typeof body.name === 'string' ? body.name.slice(0, 80) : undefined);
    return { ...s, state: statePayload({ ...ctx, auth: { role } }) };
  });

  r.get('/api/auth/me', kiosk, (ctx) => ({ role: ctx.auth.role, name: ctx.auth.name ?? null }));

  r.post('/api/auth/logout', kiosk, (ctx) => {
    const bearer = /^Bearer\s+(.+)$/i.exec(String(ctx.req.headers.authorization ?? ''))?.[1]?.trim();
    if (bearer) auth.revokeSession(bearer);
    return { ok: true };
  });

  r.put('/api/auth/pin', staff, async (ctx) => {
    const body = await ctx.json<{ pin?: unknown }>();
    auth.setPin(String(body.pin ?? ''));
    return { ok: true, note: 'PIN changed; staff must sign in again (paired kiosks stay paired).' };
  });

  r.post('/api/kiosks/revoke', staff, () => ({ ok: true, revoked: auth.revokeAllKiosks() }));

  // ---- state & realtime -------------------------------------------------------------------

  r.get('/api/state', kiosk, (ctx) => statePayload(ctx));

  r.get('/api/events', { access: 'kiosk', queryToken: true }, (ctx) => {
    const origin = ctx.req.headers.origin;
    const extra: Record<string, string> = {};
    if (origin && st.corsOrigins().some((o) => o === origin || o === '*')) {
      extra['access-control-allow-origin'] = origin;
      extra.vary = 'Origin';
    }
    bus.attach(ctx.req, ctx.res, { stats: queue.statsSnapshot(), printers: printers.list().map(publicPrinter), jobs: queue.list({ active: true, limit: 50 }) }, extra);
    return HANDLED;
  });

  // ---- attendees ----------------------------------------------------------------------------

  r.get('/api/attendees', kiosk, (ctx) => {
    const q = ctx.query;
    const t0 = performance.now();
    const res = attendees.index.search({
      q: q.get('q') ?? undefined,
      category: q.get('category') ?? undefined,
      checkedIn: boolParam(q.get('checkedIn')),
      limit: clampInt(q.get('limit'), 1, 500, 20),
      offset: clampInt(q.get('offset'), 0, 1_000_000, 0),
    });
    return { ...res, tookMs: Math.round((performance.now() - t0) * 100) / 100 };
  });

  r.get('/api/attendees/export.csv', staff, () => {
    const cols = ['code', 'first', 'last', 'company', 'title', 'category', 'email', 'phone', 'checkedInAt', 'printedCount', 'lastPrintedAt', 'source'] as const;
    const esc = (v: unknown) => {
      const s = v === null || v === undefined ? '' : String(v);
      return /[",\r\n]/.test(s) || /^[=+\-@]/.test(s) ? `"${(/^[=+\-@]/.test(s) ? "'" : '') + s.replace(/"/g, '""')}"` : s;
    };
    const lines = [cols.join(',')];
    for (const a of attendees.index.values()) {
      lines.push(cols.map((c) => esc((a as unknown as Record<string, unknown>)[c])).join(','));
    }
    return new Reply(200, '﻿' + lines.join('\r\n') + '\r\n', {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': 'attachment; filename="attendees.csv"',
      'cache-control': 'no-store',
    });
  });

  r.get('/api/attendees/by-code/:code', kiosk, (ctx) => {
    const a = attendees.getByCode(ctx.params.code!);
    if (!a) throw new HttpError(404, 'attendee not found');
    return a;
  });

  r.get('/api/attendees/:id', kiosk, (ctx) => {
    const a = attendees.get(ctx.params.id!) ?? attendees.getByCode(ctx.params.id!);
    if (!a) throw new HttpError(404, 'attendee not found');
    return { ...a, jobs: queue.list({ attendeeId: a.id, limit: 10 }) };
  });

  r.post('/api/attendees', kiosk, async (ctx) => {
    if (ctx.auth.role !== 'staff' && !settings.get('kioskWalkup')) throw new HttpError(403, 'Walk-up registration is staff-only at this event');
    const body = await ctx.json<Record<string, unknown>>();
    if (ctx.auth.role !== 'staff') delete body.code;
    const res = service.register(body);
    return Reply.json(201, res);
  });

  r.patch('/api/attendees/:id', kiosk, async (ctx) => {
    const body = await ctx.json<Record<string, unknown>>();
    if (ctx.auth.role !== 'staff') {
      // self-service typo fixes only
      for (const k of Object.keys(body)) if (!['first', 'last', 'company', 'title'].includes(k)) throw new HttpError(403, `${k} can only be changed by staff`);
    }
    return service.update(ctx.params.id!, body);
  });

  r.post('/api/attendees/import', { access: 'staff', maxBody: 25 * 1024 * 1024 }, async (ctx) => {
    let csv: string;
    let opts: { mapping?: Record<string, unknown>; dryRun?: boolean; hasHeader?: boolean; delimiter?: string } = {};
    const ct = String(ctx.req.headers['content-type'] ?? '');
    if (/^text\/(csv|plain)/.test(ct)) {
      csv = await ctx.text();
      opts = { dryRun: boolParam(ctx.query.get('dryRun')) ?? false };
    } else {
      const body = await ctx.json<{ csv?: unknown; mapping?: Record<string, unknown>; dryRun?: unknown; hasHeader?: unknown; delimiter?: unknown }>();
      if (typeof body.csv !== 'string') throw new HttpError(400, 'csv (text) is required');
      csv = body.csv;
      opts = {
        mapping: body.mapping && typeof body.mapping === 'object' ? body.mapping : undefined,
        dryRun: body.dryRun === true,
        hasHeader: body.hasHeader === false ? false : undefined,
        delimiter: typeof body.delimiter === 'string' ? body.delimiter : undefined,
      };
    }
    return importCsv(st, csv, opts);
  });

  // ---- check-in & print ---------------------------------------------------------------------

  r.post('/api/checkin', kiosk, async (ctx) => {
    const body = await ctx.json<Record<string, unknown>>();
    if (ctx.auth.role !== 'staff') delete body.reprint;
    return service.checkIn(body);
  });

  r.post('/api/checkin/undo', staff, async (ctx) => {
    const body = await ctx.json<{ id?: unknown; code?: unknown }>();
    const a = attendees.find(body);
    if (!a) throw new HttpError(404, 'attendee not found');
    const rec = attendees.undoCheckIn(a.id);
    bus.emit('attendee', rec);
    service.emitStats();
    return rec;
  });

  r.post('/api/print', kiosk, async (ctx) => {
    const body = await ctx.json<Record<string, unknown>>();
    const a = attendees.find({ id: body.attendeeId, code: body.code });
    if (!a) throw new HttpError(404, 'attendee not found');
    if (ctx.auth.role !== 'staff') {
      if (a.printedCount > 0) throw new HttpError(409, 'This badge was already printed — ask staff for a reprint.', { code: 'already-printed' });
      const active = queue.list({ attendeeId: a.id, active: true, limit: 1 });
      if (active.length) return Reply.json(202, { job: active[0], duplicate: true });
    }
    const { job, duplicate } = queue.enqueue({
      attendeeId: a.id,
      template: typeof body.template === 'string' ? body.template : undefined,
      copies: ctx.auth.role === 'staff' && body.copies !== undefined ? Number(body.copies) : undefined,
      slot: body.slot !== undefined ? Number(body.slot) : undefined,
      profileId: typeof body.profileId === 'string' ? body.profileId : undefined,
      printerId: typeof body.printerId === 'string' ? body.printerId : undefined,
      requestId: typeof body.requestId === 'string' ? body.requestId : undefined,
    });
    return Reply.json(202, { job, duplicate });
  });

  r.post('/api/print/batch', staff, async (ctx) => {
    const body = await ctx.json<{ attendeeIds?: unknown; category?: unknown; onlyNotPrinted?: unknown; template?: unknown; profileId?: unknown; printerId?: unknown }>();
    let list: AttendeeRecord[];
    if (Array.isArray(body.attendeeIds)) list = body.attendeeIds.map((id) => attendees.get(String(id))).filter((a): a is AttendeeRecord => !!a);
    else list = attendees.index.search({ category: typeof body.category === 'string' ? body.category : undefined, limit: 500_000 }).items;
    if (body.onlyNotPrinted !== false) list = list.filter((a) => a.printedCount === 0);
    if (list.length === 0) throw new HttpError(400, 'nothing to print');
    if (list.length > 5000) throw new HttpError(400, 'batch too large (max 5000)');
    const template = templates.require(typeof body.template === 'string' ? body.template : settings.get('defaultTemplate'));
    const per = Math.max(1, badgesPerSheet(template)) * 10;
    const jobs = [];
    for (let i = 0; i < list.length; i += per) {
      jobs.push(
        queue.enqueue({
          kind: 'batch',
          attendeeIds: list.slice(i, i + per).map((a) => a.id),
          template: template.id,
          profileId: typeof body.profileId === 'string' ? body.profileId : undefined,
          printerId: typeof body.printerId === 'string' ? body.printerId : undefined,
        }).job,
      );
    }
    return Reply.json(202, { jobs, attendees: list.length, sheets: Math.ceil(list.length / Math.max(1, badgesPerSheet(template))) });
  });

  r.get('/api/jobs', kiosk, (ctx) =>
    queue.list({
      limit: clampInt(ctx.query.get('limit'), 1, 500, 50),
      state: ctx.query.get('state') ?? undefined,
      active: boolParam(ctx.query.get('active')),
      attendeeId: ctx.query.get('attendeeId') ?? undefined,
    }),
  );
  r.get('/api/jobs/:id', kiosk, (ctx) => queue.require(ctx.params.id!));
  r.post('/api/jobs/:id/retry', kiosk, (ctx) => queue.retry(ctx.params.id!));
  r.post('/api/jobs/:id/cancel', staff, (ctx) => queue.cancel(ctx.params.id!));

  // ---- previews -----------------------------------------------------------------------------

  const preview = async (ctx: Ctx, att: ReturnType<typeof toCoreAttendee>) => {
    const tid = ctx.query.get('template') || settings.get('defaultTemplate');
    const template = templates.require(tid);
    const profileId = ctx.query.get('profileId') || settings.get('defaultProfileId');
    const profile = profileId ? (profiles.get(profileId) ?? null) : null;
    const dpi = clampInt(ctx.query.get('dpi'), 50, 300, 150);
    const slot = clampInt(ctx.query.get('slot'), 0, 63, 0);
    const out = renderJob(
      {
        kind: 'badge',
        template,
        attendees: [att],
        slot,
        profile,
        dpi,
        context: { eventName: settings.get('eventName') || undefined, eventDate: settings.get('eventDate') || undefined, venue: settings.get('venue') || undefined, backText: settings.get('backText') || undefined },
        logo: decodeLogo(settings.get('logoPng')),
      },
      st.fonts(),
    );
    return new Reply(200, encodePng(out.pages[0]!, { dpi, level: 6 }), {
      'content-type': 'image/png',
      'cache-control': 'no-store',
      ...(out.warnings.length ? { 'x-badge-warnings': encodeURIComponent(out.warnings.join(' | ')).slice(0, 2000) } : {}),
    });
  };

  r.get('/api/preview/:attendeeId.png', { access: 'kiosk', queryToken: true }, (ctx) => {
    const a = attendees.get(ctx.params.attendeeId!) ?? attendees.getByCode(ctx.params.attendeeId!);
    if (!a) throw new HttpError(404, 'attendee not found');
    return preview(ctx, toCoreAttendee(a));
  });

  r.post('/api/preview.png', kiosk, async (ctx) => {
    const body = await ctx.json<{ attendee?: Record<string, unknown> }>();
    const input = cleanInput(body.attendee ?? {});
    return preview(ctx, { ...input, code: input.code ?? 'PREVIEW' } as ReturnType<typeof toCoreAttendee>);
  });

  // ---- templates ----------------------------------------------------------------------------

  r.get('/api/templates', kiosk, () => templates.list());
  r.get('/api/templates/:id', kiosk, (ctx) => templates.require(ctx.params.id!));
  r.put('/api/templates/:id', { access: 'staff', maxBody: 512 * 1024 }, async (ctx) => templates.put(ctx.params.id!, await ctx.json()));
  r.delete('/api/templates/:id', staff, (ctx) => templates.remove(ctx.params.id!));

  // ---- printers -----------------------------------------------------------------------------

  r.get('/api/printers', kiosk, () => printers.list().map(publicPrinter));

  r.post('/api/printers/discover', staff, async (ctx) => {
    const body = await ctx.json<{ timeoutMs?: unknown }>();
    return printers.discover({ mdnsTimeoutMs: clampInt(body.timeoutMs, 500, 10_000, 3000) });
  });

  r.post('/api/printers', staff, async (ctx) => {
    const p = await printers.add(await ctx.json());
    bus.emit('printer', p);
    return Reply.json(201, publicPrinter(p));
  });

  r.post('/api/printers/cups-setup', staff, async (ctx) => {
    const body = await ctx.json<{ deviceUri?: unknown; ppd?: unknown; model?: unknown; queue?: unknown; add?: unknown }>();
    const deviceUri = requireString(body as Record<string, unknown>, 'deviceUri', 500);
    const queueName = typeof body.queue === 'string' && body.queue ? body.queue : 'Pantum_BP2310';
    const res = await cupsSetup(st.exec, {
      queue: queueName,
      deviceUri,
      ppd: typeof body.ppd === 'string' ? body.ppd : undefined,
      model: typeof body.model === 'string' ? body.model : undefined,
    });
    if (res.ok && body.add !== false) {
      const p = await printers.add({ backend: 'cups', queue: queueName, makeDefault: true });
      return { ...res, printer: publicPrinter(p) };
    }
    return res;
  });

  r.patch('/api/printers/:id', staff, async (ctx) => {
    const p = printers.update(ctx.params.id!, await ctx.json());
    bus.emit('printer', p);
    return publicPrinter(p);
  });

  r.delete('/api/printers/:id', staff, (ctx) => ({ ok: printers.remove(ctx.params.id!) }));

  r.post('/api/printers/:id/refresh', staff, async (ctx) => {
    const p = await printers.reprobe(ctx.params.id!).catch(async () => printers.refreshStatus(ctx.params.id!));
    bus.emit('printer', p);
    return publicPrinter(p);
  });

  r.get('/api/printers/:id/options', staff, async (ctx) => {
    const p = printers.require(ctx.params.id!);
    let options = p.driverOptions;
    let usb: { pageSizes: string[]; customLimitsMm: ReturnType<typeof customLimitsMm> } | null = null;
    if (p.backend === 'cups') {
      const b = printers.backendFor(p) as CupsBackend;
      options = await b.driverOptions(true);
    } else if (p.backend === 'usb-direct') {
      const drv = await loadPantumDriver().catch((e: Error) => {
        throw new HttpError(503, e.message);
      });
      usb = { pageSizes: usbDirectPageSizes(drv), customLimitsMm: customLimitsMm(drv) };
    }
    return {
      printerId: p.id,
      backend: p.backend,
      options,
      // station page-size names (B5 = ISO B5 → the driver's ISOB5); usb-direct also lists the driver's own sizes
      pageSizes: usb ? [...new Set([...Object.keys(NAMED_PAGE_SIZES), 'Custom'])] : Object.keys(NAMED_PAGE_SIZES),
      driverPageSizes: usb?.pageSizes,
      customLimitsMm: usb?.customLimitsMm,
      device: p.device,
      note:
        p.backend === 'cups'
          ? 'Options come live from the printer driver (lpoptions -l).'
          : p.backend === 'usb-direct'
            ? 'Orbit USB driver for the Pantum BP2300/BP2310 series: 600 dpi, paper type sets the fuser mode, density 0/2/4. The printer takes a sheet from the manual slot when one is inserted.'
            : p.backend === 'ipp'
              ? 'Driverless IPP: paper type/tray are sent as media-col; there are no driver options.'
              : 'Virtual printer: settings only affect the saved PNGs.',
      syntheticPaperGuidance: SYNTHETIC_PAPER_GUIDANCE,
    };
  });

  r.post('/api/printers/:id/test', staff, async (ctx) => {
    const p = printers.require(ctx.params.id!);
    const body = await ctx.json<{ profileId?: unknown; template?: unknown }>();
    const { job } = queue.enqueue({
      kind: 'test',
      printerId: p.id,
      profileId: typeof body.profileId === 'string' ? body.profileId : undefined,
      template: typeof body.template === 'string' ? body.template : undefined,
    });
    return Reply.json(202, { job });
  });

  r.post('/api/printers/:id/calibration-page', staff, async (ctx) => {
    const p = printers.require(ctx.params.id!);
    const body = await ctx.json<{ profileId?: unknown; template?: unknown }>();
    const { job } = queue.enqueue({
      kind: 'calibration',
      printerId: p.id,
      profileId: typeof body.profileId === 'string' ? body.profileId : undefined,
      template: typeof body.template === 'string' ? body.template : undefined,
    });
    return Reply.json(202, { job });
  });

  // ---- media profiles -----------------------------------------------------------------------

  const withDriverCheck = (profile: ReturnType<typeof profiles.require>) => {
    const p = profile.printerId ? printers.get(profile.printerId) : printers.defaultPrinter();
    const driver = p?.driverOptions ?? [];
    return {
      ...profile,
      driverErrors: p?.backend === 'cups' || p?.backend === 'usb-direct' ? validateDriverOptions(profile, driver) : [],
      cupsOptions: p?.backend === 'cups' ? cupsOptions(profile, driver) : undefined,
    };
  };
  const assertDriverOk = (profile: ReturnType<typeof profiles.require>) => {
    const p = profile.printerId ? printers.get(profile.printerId) : undefined;
    if (p?.backend === 'cups' || p?.backend === 'usb-direct') {
      const errors = validateDriverOptions(profile, p.driverOptions);
      if (errors.length) throw new HttpError(400, 'driver settings do not match the printer', { errors });
    }
  };

  r.get('/api/media-profiles', kiosk, () => profiles.list().map(withDriverCheck));
  r.get('/api/media-profiles/guidance', kiosk, () => ({ syntheticPaper: SYNTHETIC_PAPER_GUIDANCE, pageSizes: NAMED_PAGE_SIZES }));
  r.get('/api/media-profiles/:id', kiosk, (ctx) => withDriverCheck(profiles.require(ctx.params.id!)));
  r.post('/api/media-profiles', staff, async (ctx) => {
    const body = await ctx.json<Record<string, unknown>>();
    const created = st.db.tx(() => {
      const p = profiles.create(body);
      assertDriverOk(p);
      return p;
    });
    return Reply.json(201, withDriverCheck(created));
  });
  r.put('/api/media-profiles/:id', staff, async (ctx) => {
    const body = await ctx.json<Record<string, unknown>>();
    const updated = st.db.tx(() => {
      const p = profiles.update(ctx.params.id!, body);
      assertDriverOk(p);
      return p;
    });
    return withDriverCheck(updated);
  });
  r.delete('/api/media-profiles/:id', staff, (ctx) => {
    if (!profiles.delete(ctx.params.id!)) throw new HttpError(404, 'media profile not found');
    if (settings.get('defaultProfileId') === ctx.params.id) settings.set('defaultProfileId', null);
    return { ok: true };
  });
  r.post('/api/media-profiles/import', staff, async (ctx) => profiles.import(await ctx.json()));
  r.get('/api/media-profiles/:id/export', staff, (ctx) => {
    const p = profiles.require(ctx.params.id!);
    return new Reply(200, JSON.stringify(profiles.export(p.id), null, 2), {
      'content-type': 'application/json; charset=utf-8',
      'content-disposition': `attachment; filename="${p.name.replace(/[^A-Za-z0-9._-]+/g, '-')}.orbit-profile.json"`,
    });
  });

  // ---- settings, API keys, sync, webhooks, hub ------------------------------------------------

  r.get('/api/settings', staff, () => settings.publicView());
  r.put('/api/settings', { access: 'staff', maxBody: 3 * 1024 * 1024 }, async (ctx) => {
    const body = await ctx.json<Record<string, unknown>>();
    if (body.defaultTemplate !== undefined) templates.require(String(body.defaultTemplate));
    if (typeof body.defaultProfileId === 'string' && body.defaultProfileId) profiles.require(body.defaultProfileId);
    if (typeof body.logoPng === 'string' && body.logoPng && !decodeLogo(body.logoPng)) throw new HttpError(400, 'logoPng is not a readable PNG');
    const changed = settings.update(body);
    bus.emit('settings', { changed });
    return settings.publicView();
  });
  r.post('/api/settings/webhook-secret', staff, async (ctx) => {
    const body = await ctx.json<{ rotate?: unknown }>();
    if (body.rotate === true) settings.set('webhookSecret', randomToken('whsec_', 24));
    return { webhookSecret: settings.get('webhookSecret') };
  });

  r.get('/api/api-keys', staff, () => auth.listApiKeys());
  r.post('/api/api-keys', staff, async (ctx) => {
    const body = await ctx.json<{ name?: unknown }>();
    const k = auth.createApiKey(typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 80) : 'On-site software');
    return Reply.json(201, { ...k, note: 'Copy this key now — it is shown only once.' });
  });
  r.delete('/api/api-keys/:id', staff, (ctx) => {
    if (!auth.revokeApiKey(ctx.params.id!)) throw new HttpError(404, 'API key not found');
    return { ok: true };
  });

  r.get('/api/sync/status', staff, () => sync.status());
  r.post('/api/sync/now', staff, async () => {
    try {
      return await sync.syncNow();
    } catch (e) {
      throw new HttpError(502, `Sync failed: ${(e as Error).message}`);
    }
  });
  r.post('/api/sync/reset', staff, () => {
    sync.reset();
    return { ok: true };
  });

  r.get('/api/webhooks/status', staff, () => ({ url: settings.get('webhookUrl'), ...webhooks.stats() }));
  r.post('/api/webhooks/retry', staff, () => ({ requeued: webhooks.retryAll() }));
  r.post('/api/webhooks/test', staff, () => {
    const p = webhooks.emit('attendee.updated', { attendee: { code: 'TEST', first: 'Test', last: 'Webhook' } });
    if (!p) throw new HttpError(400, 'Set webhookUrl first');
    return { queued: p.id };
  });

  r.get('/api/hub', staff, () => ({
    configured: !!st.hubLink,
    connected: st.hubLink?.connected ?? false,
    lastError: st.hubLink?.lastError ?? null,
    hubUrl: st.config.hubUrl ?? settings.getRaw<string | null>('hubUrl', null),
    status: st.hubStatus(),
  }));

  // ---- v1 integration API (X-Api-Key) -------------------------------------------------------

  r.post('/api/v1/print', apikey, async (ctx) => {
    const res = service.printRequest(await ctx.json(), 'api');
    return Reply.json(res.duplicate ? 200 : 202, { job: res.job, attendee: res.attendee, duplicate: res.duplicate, created: res.created });
  });

  r.post('/api/v1/attendees/bulk', { access: 'apikey', maxBody: 25 * 1024 * 1024 }, async (ctx) => {
    const body = await ctx.json<unknown>();
    const items = Array.isArray(body) ? body : body && typeof body === 'object' && Array.isArray((body as { items?: unknown }).items) ? (body as { items: unknown[] }).items : null;
    if (!items) throw new HttpError(400, 'body must be {items: Attendee[]} or an array');
    if (items.length > 50_000) throw new HttpError(413, 'max 50 000 attendees per request');
    const upserts = [];
    const errors: { index: number; error: string }[] = [];
    let deleted = 0;
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      try {
        if (!it || typeof it !== 'object') throw new HttpError(400, 'not an object');
        const o = it as Record<string, unknown>;
        const code = normaliseCode(o.code);
        if (!code) throw new HttpError(400, 'code is required');
        if (o.deleted === true) {
          if (attendees.softDelete(code)) deleted++;
          continue;
        }
        const input = { ...cleanInput(o), code };
        if (!attendees.getByCode(code) && !input.first && !input.last) throw new HttpError(400, 'first or last name is required');
        upserts.push(input);
      } catch (e) {
        errors.push({ index: i, error: (e as Error).message });
      }
    }
    const res = attendees.bulkUpsert(upserts, 'api');
    if (res.inserted + res.updated + deleted > 0) {
      bus.emit('import', { source: 'api', inserted: res.inserted, updated: res.updated, deleted });
      service.emitStats();
    }
    return { inserted: res.inserted, updated: res.updated, unchanged: res.unchanged, deleted, errors };
  });

  r.get('/api/v1/attendees/:code', apikey, (ctx) => {
    const a = attendees.getByCode(ctx.params.code!);
    if (!a) throw new HttpError(404, 'attendee not found');
    return a;
  });

  r.post('/api/v1/checkin', apikey, async (ctx) => {
    const body = await ctx.json<Record<string, unknown>>();
    return service.checkIn({ code: body.code, id: undefined, print: body.print === true });
  });

  r.get('/api/v1/jobs/:id', apikey, (ctx) => {
    const j = queue.get(ctx.params.id!) ?? queue.getByRequestId(ctx.params.id!);
    if (!j) throw new HttpError(404, 'job not found');
    return j;
  });

  r.get('/api/v1/status', apikey, () => {
    const p = printers.defaultPrinter();
    return {
      station: settings.get('stationName'),
      version: VERSION,
      stats: queue.statsSnapshot(),
      printer: p ? { id: p.id, name: p.name, backend: p.backend, online: !!p.status && !p.status.offline, status: p.status } : null,
    };
  });
}

/** CSV import with mapping (by column index or header name) and dry-run preview. */
export function importCsv(
  st: Station,
  csv: string,
  opts: { mapping?: Record<string, unknown>; dryRun?: boolean; hasHeader?: boolean; delimiter?: string },
) {
  if (!csv.trim()) throw new HttpError(400, 'the CSV is empty');
  const parsed = parseCsv(csv, opts.delimiter ? { delimiter: opts.delimiter as ',' } : {});
  const hasHeader = opts.hasHeader ?? true;
  const headers = hasHeader ? (parsed.rows[0] ?? []) : (parsed.rows[0] ?? []).map((_, i) => `Column ${i + 1}`);
  let mapping: ColumnMapping;
  const guessed = guessMapping(headers);
  if (opts.mapping) {
    mapping = {};
    for (const [field, v] of Object.entries(opts.mapping)) {
      if (!(FIELDS as readonly string[]).includes(field)) throw new HttpError(400, `mapping: unknown field ${field}`);
      if (v === null || v === undefined || v === '' || v === -1) continue;
      const idx = typeof v === 'number' ? v : headers.findIndex((h) => h.trim().toLowerCase() === String(v).trim().toLowerCase());
      if (!Number.isInteger(idx) || idx < 0 || idx >= headers.length) throw new HttpError(400, `mapping: column ${String(v)} not found for ${field}`);
      mapping[field as keyof ColumnMapping] = idx;
    }
  } else mapping = guessed;
  if (mapping.first === undefined && mapping.last === undefined && mapping.fullName === undefined) {
    throw new HttpError(400, 'Map at least one name column (first, last or fullName)', { headers, mapping, guessed });
  }
  const cell = (row: string[], f: keyof ColumnMapping) => (mapping[f] === undefined ? '' : (row[mapping[f]!] ?? ''));
  const res = mapRows(parsed.rows, mapping, {
    hasHeader,
    makeCode: (_i, row) => contentCode('C', [cell(row, 'first'), cell(row, 'last'), cell(row, 'fullName'), cell(row, 'email'), cell(row, 'company')]),
  });
  const inputs = [];
  const invalid: { row: number; reason: string }[] = [];
  for (const a of res.attendees) {
    try {
      inputs.push({ ...cleanInput(a as unknown as Record<string, unknown>), code: normaliseCode(a.code) });
    } catch (e) {
      invalid.push({ row: -1, reason: `${a.code}: ${(e as Error).message}` });
    }
  }
  const mappingByHeader = Object.fromEntries(Object.entries(mapping).map(([f, i]) => [f, headers[i as number] ?? null]));
  const base = {
    headers,
    mapping,
    mappingByHeader,
    guessed,
    delimiter: parsed.delimiter,
    total: inputs.length,
    skipped: [...res.skipped, ...invalid],
    duplicates: res.duplicates,
    warnings: parsed.warnings,
  };
  if (opts.dryRun) {
    let existing = 0;
    for (const i of inputs) if (i.code && st.attendees.getByCode(i.code)) existing++;
    return {
      dryRun: true,
      ...base,
      new: inputs.length - existing,
      existing,
      preview: inputs.slice(0, 20).map((i) => ({ ...i, exists: !!(i.code && st.attendees.getByCode(i.code)) })),
    };
  }
  const t0 = performance.now();
  const out = st.attendees.bulkUpsert(inputs, 'csv');
  st.bus.emit('import', { source: 'csv', inserted: out.inserted, updated: out.updated });
  st.service.emitStats();
  return { dryRun: false, ...base, inserted: out.inserted, updated: out.updated, unchanged: out.unchanged, tookMs: Math.round(performance.now() - t0) };
}
