# @orbit/badge-station

The badge station is the venue's print and check-in server. It runs on whatever box drives the printer: the
tablet itself on Orbit OS, a Raspberry Pi, a small x86 box with CUPS, a Mac, or Termux on Android for the
ipp/virtual backends. Plain Node 22 is enough. It uses only `node:http` and `node:sqlite`, has no native
dependencies and needs no build step.

The station does the following:
- Keeps the attendee database: CSV import with column mapping and a dry-run preview, 20k-attendee search in under 50 ms, check-in, walk-up registration.
- Runs a print queue with one serial worker per printer. It retries with backoff and gives a staff-readable message for out-of-paper, jam, toner and offline problems.
- Supports four print backends. They are described below; it auto-detects which one works.
- Stores media profiles (paper size, type, tray, darkness, raw driver options) and calibration (offset, scale, margins). It prints calibration and test pages.
- Offers a REST API, SSE realtime, an `X-Api-Key` integration API, signed outbound webhooks and pull sync for the agency's on-site software.
- Links to the Orbit hub as a helper device with capability `badge-print`.
- Serves the kiosk PWA (`badges/kiosk/dist`) with SPA fallback, immutable hashed assets and gzip.

## Quick start

```sh
cd badges/station
npm install
npm start                       # or: node bin/station.mjs start
#   → prints the staff PIN on first run, listens on :7300
```

Open `http://<station-ip>:7300` on the tablet. On first run there is a **virtual printer** that writes PNGs to
`station-data/virtual-printer/`, so the whole flow can be rehearsed without hardware.

> Node 22.18+ runs the TypeScript sources directly (built-in type stripping, no build step). The station, badge-core
> and the usb-direct driver (`@orbit/pantum-driver`) all use only erasable TypeScript, so no extra Node flags are
> needed. The driver is loaded lazily: a station copied without `badges/driver` still boots and only usb-direct
> printing reports "USB driver could not be loaded".

### Configuration (environment)

| Variable | Default | |
|---|---|---|
| `PORT` | `7300` | HTTP port |
| `STATION_HOST` | `0.0.0.0` | bind address |
| `STATION_DATA_DIR` | `./station-data` | SQLite DB, spool, virtual-printer output |
| `STATION_PIN` | random 6 digits, printed on first run | staff PIN (4–12 digits) |
| `HUB_URL` | – | Orbit hub, e.g. `http://hub.local:8787` (then run `station pair-hub`) |
| `KIOSK_DIST` | `../kiosk/dist` | kiosk build to serve |
| `STATION_CORS_ORIGINS` | – | extra CORS origins (comma separated), added to the `corsOrigins` setting |
| `STATION_DEV=1` | off | also allow the Vite dev server origins (`localhost:5173/4173`) |
| `STATION_NAME` | `Badge Station` | name shown in webhooks / hub |
| `LOG_LEVEL` | `info` | `debug` · `info` · `warn` · `error` · `silent` |

### CLI

```
station start                          run the server (default)
station pair-hub [--hub URL] [--name]  pair with the Orbit hub (prompts for the 6-digit code)
station create-api-key [name]          create an X-Api-Key for the on-site software (shown once)
station reset-pin [pin]                set the staff PIN (random when omitted); signs out staff sessions
station import <file.csv> [--dry-run]  import attendees from CSV (column mapping is guessed)
station virtual-printer [--port 7391]  run a fake driverless IPP printer (writes PNGs) for rehearsals
```

`npm run station -- <command>` or `node bin/station.mjs <command>`.

## Print backends

The renderer (`@orbit/badge-core`) always produces the **final page bitmap at exact media size** with the media
profile's calibration applied. Every backend therefore prints at 100 % with no driver scaling.

| Backend | Use it for | How it prints |
|---|---|---|
| `usb-direct` (**preferred for the USB-only Pantum BP2310**) | Station on Linux with the printer on USB, on any CPU: Orbit OS on the tablet, a Pi, x86 | `@orbit/pantum-driver`. Renders at 600 dpi, encodes Pantum's page stream, writes it to `/dev/usb/lpN`. No CUPS and no Pantum binary. |
| `cups` | x86 box with CUPS + Pantum's official driver, or any CUPS queue | Badge → PDF (DeviceGray, exact media size) → `lp -d <queue> -n <copies> -o …`. Driver options come live from `lpoptions -l`. |
| `ipp` | Network printers (Mopria/AirPrint), and USB printers through `ipp-usb` | Driverless PWG Raster / URF `Print-Job` with `media-col` (size, type, source). |
| `virtual` | Rehearsals and demos | Writes each page as a PNG. |

Discovery (`POST /api/printers/discover`) runs all of these in parallel and returns a recommendation:
- CUPS queues and USB device URIs (`lpstat -v`, `lpinfo -v`), with the IEEE-1284 Device ID and its `CMD:` command set.
- usblp devices (`/sys/class/usbmisc/lp*`), for usb-direct.
- mDNS `_ipp._tcp` / `_ipps._tcp` (a 3-second browse).

Its answer is one of:
- **usb-direct**: when a Pantum BP23xx is on usblp.
- **cups**: when there is a Pantum or USB queue.
- **`lpadmin`**: when a USB printer has no queue yet, it returns the exact command.
- **ipp**: for network printers.

### usb-direct notes

- Add the printer with `POST /api/printers {"backend":"usb-direct","uri":"/dev/usb/lp0"}`. Use `"usblp:auto"` to pick the first Pantum found. Only `/dev/usb/lpN` paths are accepted.
- The station user needs write access to the device: `sudo usermod -aG lp <user>`, then log in again. Do **not** also give CUPS a queue for this printer, because both would write to the same device.
- Media profile mapping:
  - Page sizes A4/A5/A6/Letter/Legal map as named. B5 (ISO 176×250) → `ISOB5`; `4x6` and Custom → mm.
  - Custom sizes must be 74.8–218 × 147.8–360 mm.
  - Paper types: `Card`→`Cardstock`, `Thin`→`Tissue`. Thick, Envelope, Transparency, Cardstock and Label switch the fuser to heavy-media mode.
  - Darkness maps to density 0/2/4. `driverOptions` `TonerMode=True` turns on toner save; `ImageRotation` and `NegativePrint` are also supported.
  - `inputSlot` and `resolution` are ignored: the printer takes a manual-feed sheet when one is inserted, and it prints at 600 dpi only.
- The stream is one-way. A job is "done" when every byte was written; paper-out and jam are not visible through `/dev/usb/lp`. A write that fails after bytes were sent is **not** retried automatically, because that could print the badge twice. Staff press Retry if no badge came out.
- Before the first event, follow the driver's safe first-print procedure in `badges/driver/README.md`.

### Media profiles, calibration and synthetic paper

A profile stores:
- `pageSize` (named size, or `Custom` with `customWmm`/`customHmm`), `mediaType`, `inputSlot`, `darkness`, `resolution`, and raw `driverOptions`. These are validated against the printer's live option list for cups and usb-direct.
- Calibration: `offsetXmm`, `offsetYmm`, `scalePct`.
- Margins: `printableMarginMm` (unprintable edge) and `bleedSafeMm`.
- `copies`, `orientation`, `collate`.

To calibrate:
1. Print `POST /api/printers/:id/calibration-page {profileId}`. The page has mm rulers on all edges, a centre crosshair and the template's slot outlines.
2. Measure the page and enter the offsets in the profile.
3. Reprint to check.

Profiles move between stations with `GET /api/media-profiles/:id/export` and `POST /api/media-profiles/import`.

Synthetic / non-tear paper: use only **laser-rated (polyester)** sheets. Polypropylene or "inkjet" synthetic paper
can melt in the fuser. Check the printer's maximum media weight, feed sheets one at a time through the manual slot,
and start with the heaviest media type. Run a 1-sheet test before batching. `GET /api/media-profiles/guidance`
returns this text for the UI.

## Auth

| Who | How | Can do |
|---|---|---|
| Staff | `POST /api/auth/pin {pin}` → `{token}` (12 h), sent as `Authorization: Bearer sst_…` | everything |
| Kiosk tablet | `POST /api/auth/pin {pin, kiosk:true, name}` once → long-lived `kio_…` token | search, check-in, walk-up (if `kioskWalkup`), print once per attendee, preview, retry |
| On-site software | `X-Api-Key: obk_…` (create in Staff → Settings or `station create-api-key`; shown once, stored as sha256) | `/api/v1/*` only |

Five wrong PINs from one client lock PIN entry for 60 s. Changing the PIN signs out staff; paired kiosks stay
paired until `POST /api/kiosks/revoke`.

## REST API (JSON, port 7300)

Errors look like `{"error": "human message", ...details}` with a matching HTTP status. Responses are gzipped when
the client accepts it.

**Health and auth.**
`GET /api/health` (public) · `POST /api/auth/pin` · `GET /api/auth/me` · `POST /api/auth/logout` · `PUT /api/auth/pin` (staff) · `POST /api/kiosks/revoke` (staff)

**State and realtime.**
`GET /api/state` gives station, event, config, stats, printers, templates, categories, hub and sync status.
`GET /api/events` is Server-Sent Events. The token goes in `Authorization` or `?token=`, because EventSource cannot set headers.
- Events: `hello` (initial snapshot), `job`, `printer`, `stats`, `attendee`, `settings`, `import`, `notice`.
- A heartbeat comment is sent every 15 s.

**Attendees.**
- `GET /api/attendees?q=&category=&checkedIn=&limit=&offset=` searches by name, company and code: prefix plus token match, accent-insensitive, with an exact code first.
- `GET /api/attendees/:id` (id or code, with recent jobs) · `GET /api/attendees/by-code/:code` · `GET /api/attendees/export.csv` (staff).
- `POST /api/attendees` registers a walk-up: `{first, last, company?, title?, category?, email?, phone?, checkIn?=true, print?}`. It generates a code; kiosks cannot choose codes.
- `PATCH /api/attendees/:id`: kiosks may only fix `first`, `last`, `company` and `title`.
- `POST /api/attendees/import` (staff) takes `{csv, mapping?, dryRun?, hasHeader?, delimiter?}`, or a raw `text/csv` body with `?dryRun=1`.
  - `mapping` maps fields (`code first last fullName company title category email phone`) to a column index or header name. Without it, the mapping is guessed.
  - A dry run returns headers, the guessed mapping, new/existing counts, the first 20 rows, skipped rows and duplicates.

**Check-in and print.**
- `POST /api/checkin {code | id, print?}` is idempotent and returns `{attendee, alreadyCheckedIn, checkedInAt, job}`.
- `POST /api/checkin/undo {code | id}` (staff).
- `POST /api/print {attendeeId | code, template?, profileId?, printerId?, copies? (staff), slot?, requestId?}` → `202 {job, duplicate}`. A kiosk gets `409 already-printed` for a reprint.
- `POST /api/print/batch {category? | attendeeIds?, onlyNotPrinted?=true, template?, profileId?}` (staff).
- Jobs: `GET /api/jobs?active=&state=&attendeeId=&limit=` · `GET /api/jobs/:id` · `POST /api/jobs/:id/retry` · `POST /api/jobs/:id/cancel` (staff).
- Job states: `queued → rendering → sending → printing → done | failed | canceled`. `message` holds live text for the kiosk; `error` holds the staff-readable failure reason.

**Previews and templates.**
- `GET /api/preview/:attendeeId.png?template=&profileId=&dpi=50..300&slot=` · `POST /api/preview.png {attendee}`.
- `GET /api/templates` · `GET /api/templates/:id` · `PUT /api/templates/:id` (staff; custom JSON, validated by core) · `DELETE /api/templates/:id` (removes the override).

**Printers.**
- `GET /api/printers` · `POST /api/printers/discover {timeoutMs?}`.
- `POST /api/printers {backend, queue | uri, name?, makeDefault?}` probes the printer and stores its formats, resolutions, driver options and Device ID.
- `POST /api/printers/cups-setup {deviceUri, ppd | model, queue?}` runs `lpadmin -p … -E -v … -m|-P …`. When it is not permitted, it returns the exact command.
- `PATCH /api/printers/:id {name?, isDefault?, uri?}` · `DELETE /api/printers/:id` · `POST /api/printers/:id/refresh`.
- `GET /api/printers/:id/options` returns live driver options for the dropdowns, page sizes, custom limits and synthetic-paper guidance.
- `POST /api/printers/:id/test {profileId?}` · `POST /api/printers/:id/calibration-page {profileId, template?}`.
- A status poller refreshes every printer every 30 s: state, reasons, toner %. Changes go out as `printer` SSE events.

**Media profiles.**
`GET|POST /api/media-profiles` · `GET|PUT|DELETE /api/media-profiles/:id` · `POST /api/media-profiles/import` · `GET /api/media-profiles/:id/export` · `GET /api/media-profiles/guidance`.
Each profile carries `driverErrors` (checked against its printer) and the resolved `cupsOptions` for CUPS printers.

**Settings (staff).**
- `GET /api/settings`: secrets are reported as `…Set: true`, never echoed.
- `PUT /api/settings` updates any of: `stationName eventName eventDate venue backText defaultTemplate defaultProfileId renderDpi autoPrintOnCheckin kioskWalkup walkupPrefix logoPng(base64 PNG) webhookUrl sourceUrl sourceToken pullIntervalS printRequestsPull corsOrigins[]`.
- `POST /api/settings/webhook-secret {rotate?}` returns the webhook secret.
- API keys: `GET|POST /api/api-keys` · `DELETE /api/api-keys/:id`.
- Sync: `GET /api/sync/status` · `POST /api/sync/now` · `POST /api/sync/reset`.
- Webhooks: `GET /api/webhooks/status` · `POST /api/webhooks/retry` · `POST /api/webhooks/test`.
- Hub: `GET /api/hub`.

## Integration with the agency's on-site software

The station is usually on the venue LAN behind NAT, so **every flow works outbound from the station** by default.
Direct calls are an option when both sides are on the same network.

### 1. Push to the station (same LAN): `X-Api-Key`

```sh
STATION=http://192.168.1.20:7300
KEY=obk_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx      # station create-api-key "Registration app"

# upsert attendees (idempotent by code; deleted:true soft-deletes)
curl -s -X POST $STATION/api/v1/attendees/bulk -H "X-Api-Key: $KEY" -H 'content-type: application/json' -d '{
  "items": [
    {"code":"REG-001","first":"Priya","last":"Raghunathan","company":"Northwind","title":"CTO","category":"Speaker"},
    {"code":"REG-002","deleted":true}
  ]}'
# → {"inserted":1,"updated":0,"unchanged":0,"deleted":1,"errors":[]}

# print a badge — by code, or inline attendee (upserted first). requestId makes retries safe: never prints twice.
curl -s -X POST $STATION/api/v1/print -H "X-Api-Key: $KEY" -H 'content-type: application/json' -d '{
  "requestId":"onsite-7f3a", "attendee":{"code":"REG-003","first":"Anita","last":"Rao","category":"VIP"},
  "template":"a6-portrait", "copies":1 }'
# → 202 {"job":{"id":"…","state":"queued",…},"attendee":{…},"duplicate":false,"created":true}
# repeating the same requestId → 200 {"duplicate":true, "job":{…the original job…}}

curl -s $STATION/api/v1/jobs/onsite-7f3a -H "X-Api-Key: $KEY"      # job by id or requestId
curl -s $STATION/api/v1/attendees/REG-003 -H "X-Api-Key: $KEY"
curl -s -X POST $STATION/api/v1/checkin -H "X-Api-Key: $KEY" -H 'content-type: application/json' -d '{"code":"REG-003","print":true}'
curl -s $STATION/api/v1/status -H "X-Api-Key: $KEY"                # printer online / toner / queue
```

For a browser app, add its origin to the `corsOrigins` setting:
`PUT /api/settings {"corsOrigins":["https://onsite.agency.app"]}`. Preflight allows `Authorization, Content-Type, X-Api-Key, X-Request-Id`.

### 2. Pull from their software (NAT-safe, default)

Set `sourceUrl`, `sourceToken`, `pullIntervalS` (default 30) and optionally `printRequestsPull: true`. The station
calls the two endpoints below with `Authorization: Bearer <sourceToken>`; their software implements them.

```
GET {sourceUrl}/orbit/attendees?updated_since=<iso>&cursor=<opaque>&limit=500
  → { "items": [ {code, first, last, company?, title?, category?, email?, phone?, extra?, deleted?} ],
      "next_cursor": "…" (omit on the last page), "server_time": "<iso>" }
```
- The station follows `next_cursor` until it is absent, then stores the first page's `server_time` as the next `updated_since`.
- It upserts by `code` and soft-deletes items with `deleted: true`.
- On an error it keeps the last good list and shows the error in `GET /api/sync/status`.

```
GET {sourceUrl}/orbit/print-requests?after=<cursor>
  → { "items": [ {requestId, code | attendee, template?, profileId?, copies?} ], "next_cursor": "…" }
```
- Every `requestId` prints exactly once, even if it is delivered again.
- The result comes back as a `print.done` / `print.failed` webhook carrying the same `requestId`. Unknown codes are acknowledged with `print.failed`.
- The station keeps the cursor and only advances it after a page was processed.

```sh
curl -s -X PUT $STATION/api/settings -H "Authorization: Bearer $STAFF_TOKEN" -H 'content-type: application/json' -d '{
  "sourceUrl":"https://onsite.agency.app/api", "sourceToken":"<their token>", "pullIntervalS":30,
  "printRequestsPull":true, "webhookUrl":"https://onsite.agency.app/api/orbit/webhook" }'
curl -s -X POST $STATION/api/sync/now -H "Authorization: Bearer $STAFF_TOKEN"
```

### 3. Webhooks back to their software

`POST {webhookUrl}` with JSON `{id, type, at, station, attendee, job?, requestId?}`.

- `type` is one of `checkin`, `registered` (walk-up), `print.queued`, `print.done`, `print.failed`, `attendee.updated`.
- Headers: `X-Orbit-Event: <type>`, `X-Orbit-Delivery: <id>`, and `X-Orbit-Signature: t=<unix>,v1=<hex hmac_sha256(secret, t + "." + rawBody)>`.
- Delivery is at-least-once from a SQLite outbox. Retries back off exponentially (5 s doubling, up to 1 h, 15 attempts) and survive restarts.
- **Receivers must dedupe by `id`** and reject signatures more than 5 minutes off.

Verify in Node (Express shown; use the raw body):

```js
import crypto from 'node:crypto';
app.post('/api/orbit/webhook', express.raw({ type: 'application/json' }), (req, res) => {
  const header = req.get('X-Orbit-Signature') ?? '';
  const { t, v1 } = Object.fromEntries(header.split(',').map((p) => p.split('=')));
  const expected = crypto.createHmac('sha256', process.env.ORBIT_WEBHOOK_SECRET).update(`${t}.${req.body}`).digest('hex');
  const fresh = Math.abs(Date.now() / 1000 - Number(t)) <= 300;
  if (!fresh || !v1 || v1.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(v1), Buffer.from(expected))) return res.sendStatus(401);
  const event = JSON.parse(req.body);   // dedupe by event.id, then handle event.type
  res.sendStatus(204);
});
```

The station exports the same helpers: `import { signWebhook, verifyWebhookSignature } from '@orbit/badge-station'`.

### 4. Deep links

- `http://<station>:7300/#/staff/attendee/<code>`
- `http://<station>:7300/#/print?code=<code>&template=<id>`

Both open in the kiosk app, and the staff PIN is still required.

## Orbit hub link

```sh
HUB_URL=http://hub.local:8787 npm run station -- pair-hub   # enter the 6-digit code shown on the hub
HUB_URL=http://hub.local:8787 npm start
```

Pairing calls `POST /api/pair/start {name, kind:'helper', platform:'badge-station'}`, then
`POST /api/pair/complete {pairingId, code}`, and stores the device token. The station then keeps a WebSocket open
to `/ws?token=` and works like this:
- On connect and every 30 s it sends `{t:'helper.status', status:{role:'badge-station', name, event, attendees, checkedIn, printed, queue, failed, printer, toner?}, capabilities:['badge-print','status']}`.
- It answers `helper.request` actions `status` (returns the same snapshot) and `notify` (shown on the kiosk as a `notice` SSE event). Other actions are refused.
- It reconnects with backoff. A rejected token (close 4401/4001/1008) stops reconnecting and asks you to pair again.

## Development

```sh
npm test                # vitest — temp dirs, ports 7301-7309, fake IPP printer, fake CUPS shims, fake usblp
npm run typecheck       # tsc --noEmit (strict)
npx tsx scripts/bench.ts
```

The tests need neither hardware nor CUPS:
- `test/fake-cups/` emulates a Pantum BP2310 USB queue (`lp`, `lpstat`, `lpoptions`, `lpinfo`, `lpadmin`).
- core's `FakeIppPrinter` covers the ipp backend.
- usb-direct writes to a temp file under a fake sysfs tree, and the result is decoded with the driver's own `decodePantumJob`.

Layout:
- `src/station.ts` is the composition root. `routes.ts` holds the REST routes, `http.ts` the router, bodies and gzip, and `static.ts` the kiosk files.
- `attendees.ts` is the repository plus the in-memory search index. `queue.ts` is the print worker. `render.ts` covers badges, test and calibration pages. `media.ts` covers profiles, CUPS/IPP mapping and calibration.
- `printers/` holds the `cups`, `ipp`, `usb-direct` and `virtual` backends, plus the registry, mDNS and DNS codec.
- `webhooks.ts` (outbox), `sync.ts` (pull), `hub.ts` (Orbit link) and `cli.ts`.
