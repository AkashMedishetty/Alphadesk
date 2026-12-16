# Orbit Badge Station — spec

On-site badge printing that needs **no laptop**: a Lenovo Tab 4 8 Plus (kiosk) + a Pantum BP2310 (mono laser,
**USB-only/wired** model). Works fully offline at the venue; syncs with the Orbit hub and with the agency's existing on-site
software when a network is available.

## Key decision: pluggable print backends (the user's BP2310 is the WIRED / USB-only model)

**Update:** the agency's printer is the **USB-only** Pantum BP2310 (no Wi-Fi). A USB-only budget laser most likely does
NOT offer IPP-over-USB or Mopria/AirPrint, so it probably needs Pantum's own driver (a CUPS filter). Pantum's Linux driver
is confirmed for x86/x86_64 Ubuntu; an arm64 build is unconfirmed. Therefore the station supports three backends and
auto-detects which one works — never hard-code one:

| Backend | When | How |
|---|---|---|
| `cups` (**primary for the USB BP2310**) | Station on Linux/macOS with a CUPS queue for the printer (official Pantum driver on x86; on ARM only if Pantum's package has an arm64 build or the x86 filter runs under box64/qemu-user — experimental) | Render badge → **PDF** (one page per sheet, the bitmap embedded as a Flate-compressed DeviceGray image at exact media size — station implements `station/src/pdf.ts`, no deps beyond core's deflate) → `lp -d <queue> -n <copies> -o <option>=<value>… file.pdf` via `execFile`. Discover queues with `lpstat -e` / `lpstat -v`, device URIs with `lpinfo -v` (shows `usb://Pantum/BP2310…`), and **all driver options dynamically with `lpoptions -p <queue> -l`** (PageSize, MediaType, InputSlot, Resolution, toner darkness/density, etc. — whatever the Pantum PPD exposes) so the UI can show the printer's real settings. Job state via `lpstat -W not-completed -o <queue>`. All exec calls injectable for tests. |
| `ipp` (driverless) | Printers that speak IPP: network models, or USB models that expose IPP-over-USB (via `ipp-usb` on Linux) | Core's IppClient: PWG Raster / URF Print-Job with `media-col` (media-size, media-type, media-source) built from the media profile. |
| `dialog` (kiosk-side) | Stock Android tablet with no station, or as a last resort | Kiosk renders with core → PNG → hidden iframe with `@page { size }` → `window.print()` → Android print service (Pantum app / Mopria plugin; USB OTG support on Android must be tested on the real tablet). |

The station also reports the printer's IEEE-1284 Device ID when available (`/sys/class/usbmisc/lp*/device/ieee1284_id`,
or the `lpinfo -v`/`lpinfo -l -v` output) and shows its `CMD:` command set in printer setup, so on-site staff can see
whether a printer could work driverless.

One renderer (`badges/core`) runs in both the browser (kiosk preview, Android print-dialog path) and Node
(the station, API-triggered prints), so the preview is pixel-identical to what prints — and in every backend the
renderer produces the final page bitmap at exact media size, so drivers must be told **no scaling / 100%**
(`-o fit-to-page=false -o scaling=100` / `print-scaling=none`).

## Media profiles (paper size + paper type + tray + darkness + calibration)

The agency prints on **non-tearable synthetic paper** as well as normal stock, with many printer settings. Settings are
saved as named **media profiles** (e.g. "Non-tear synthetic · A4 4-up", "A6 card 200gsm", "Plain A4 fold") and each
event/template picks one. A profile stores:
- `pageSize`: named (A4, A5, A6, Letter, …) or **custom W×H mm** (mapped to the CUPS `PageSize=Custom.<w>x<h>mm` form or the PPD's named size; to IPP `media-size`).
- `mediaType`: free value chosen from what the driver/printer actually offers (CUPS `MediaType` choices from `lpoptions -l`; IPP `media-type-supported`), e.g. Plain / Thick / Thin / Label / Transparency / Card. Default suggestion for synthetic paper: the driver's heaviest "Thick"/"Label"-type setting — but the UI must say to follow the synthetic paper maker's laser guidance.
- `inputSlot`: e.g. manual feed / tray (from driver options) — heavy/synthetic media usually prints best via the manual feed.
- `darkness` / toner density and `resolution` (from driver options when present).
- `driverOptions`: any other raw `key=value` driver options (advanced, from `lpoptions -l` list, validated against it).
- `offsetXmm`, `offsetYmm`, `scalePct` (default 100): **calibration** applied by our renderer, because cheap lasers register a few mm off, which matters for pre-perforated badge sheets.
- `bleedSafeMm` (inner safe margin) and `printableMarginMm` (unprintable edge; BP2310 ~4–5 mm).
- `copies`, `orientation`, `collate`.
Station features: **calibration page** (rulers in mm on all edges + crosshairs + the template's slot outlines; staff measure and type the offset), **test print** of a sample badge with the profile, and **profile import/export** JSON so the same settings move between stations. Media profiles are part of the station data model (`media_profiles` table) and the kiosk staff UI (Printer → Media profiles editor showing the driver's live option list as dropdowns).

Synthetic/non-tear paper guidance to surface in the UI and docs (not a guarantee): use only **laser-compatible** synthetic sheets (polyester-based; PP/"inkjet" synthetic can melt in the fuser and damage it), check the printer manual's max media weight, feed singly through the manual slot, start with the heaviest media type, and run a 1-sheet test before batching.

## Components

| Path | What |
|---|---|
| `badges/core/` | Pure TypeScript, isomorphic (no DOM, no Node APIs in core logic): badge templates (JSON), layout, text shaping via `opentype.js` with a bundled OFL font, QR encoder, scanline rasterizer → `GrayBitmap`, PWG Raster + URF encoders, IPP request/response codec + client (takes a `fetch`), CSV parser. Exhaustive tests including a fake IPP printer. |
| `badges/station/` | Node 22 server (`node:http`, `node:sqlite`, minimal deps so it runs on a **small x86 box with CUPS + the Pantum driver (recommended for the USB BP2310)**, a Raspberry Pi / Orbit OS, Termux on the tablet, a Mac, or next to the hub). Attendees DB, CSV import, check-in, print queue with retries, **print backends `cups` / `ipp` (see above)**, printer discovery (CUPS queues + USB device URIs via `lpinfo -v`, mDNS `_ipp._tcp`, manual URI), **media profiles + calibration**, printer status/toner, virtual printer (writes PNGs), REST API + API keys for the existing on-site software, outbound webhooks, Orbit hub link (pairs as a helper device with capability `badge-print`), serves the kiosk PWA. Port 7300. |
| `badges/kiosk/` | Svelte 5 PWA, fullscreen on the tablet. Attendee self check-in (search, QR scan via camera `BarcodeDetector` with lazy JS fallback, USB/Bluetooth scanner "keyboard wedge"), walk-up registration, live badge preview, print. Staff mode behind a PIN: CSV import with column mapping, template designer, printer setup + test page + toner, stats, batch pre-print, reprint. Offline-first (IndexedDB cache + queued check-ins). |
| `badges/deploy/` | How to run it: stock Android (Chrome + Termux), Orbit OS service, Raspberry Pi, multi-kiosk venues. |

## Print paths (kiosk chooses automatically, staff can override)

1. **Silent via station** (default): kiosk → `POST /api/print` on the station → render (core) with the event's media profile → `cups` (USB BP2310 via Pantum driver) or `ipp` backend → printer. No dialogs.
2. **Android print dialog** (zero setup fallback): kiosk renders the bitmap with core → PNG in a hidden iframe with `@page { size: <template size> }` → `window.print()` → Android Mopria/Pantum print service. One extra tap per badge.

## Badge templates (mono laser on A4-class media)

- `a6-portrait` — single badge on A6 card stock (105×148 mm), most common for walk-ups.
- `a4-fold` — A4 folded into an A6 badge: front on top half, back (schedule / Wi-Fi / map text) upside-down on the bottom half.
- `a4-4up` — four A6 badges per A4 sheet with optional crop marks, for batch pre-printing; walk-up mode can target a single quadrant.
- `insert-4x3` — 4×3 in (102×76 mm) landscape insert for standard badge holders, placed on A4 with crop marks.
Fields: first/last name (auto-fit, largest), company, title, category band (solid black band with white text: VIP / SPEAKER / STAFF / DELEGATE…), QR (attendee code), event name, optional logo (converted to grayscale), optional back text. Margins respect printer `media-col-database` printable area when available (default 4 mm).

## Data model (station)

`attendees(id, code UNIQUE, first, last, company, title, category, email, phone, extra JSON, checked_in_at, printed_count, last_printed_at, source, updated_at)`
`print_jobs(id, attendee_id, template, state queued|rendering|sending|printing|done|failed, printer, ipp_job_id, error, attempts, created_at, updated_at)`
`printers(id, name, backend 'cups'|'ipp'|'virtual', queue (cups queue name) , uri, device_id (IEEE-1284), formats JSON, resolutions JSON, driver_options JSON (parsed `lpoptions -l`: [{key,label,choices[],default}]), last_state, markers JSON, is_default)`
`media_profiles(id, name, printer_id, page_size, custom_w_mm, custom_h_mm, media_type, input_slot, darkness, resolution, driver_options JSON, offset_x_mm, offset_y_mm, scale_pct, printable_margin_mm, bleed_safe_mm, copies, orientation, notes, updated_at)` — templates/events reference a profile id.
`settings(key, value)` — event name, default template, PIN hash, api keys (hashed), webhook URL, hub link.

## Station REST (JSON, port 7300)

Kiosk/staff (bearer = kiosk token from pairing with PIN; PIN entry for staff mode):
`GET /api/state` · `GET /api/attendees?q=&category=&limit=` · `POST /api/attendees` (walk-up) · `PATCH /api/attendees/:id` · `POST /api/attendees/import` (CSV text + column mapping) · `POST /api/checkin {code|id}` · `POST /api/print {attendeeId, template?, copies?}` · `GET /api/jobs` · `POST /api/jobs/:id/retry` · `GET /api/printers` · `POST /api/printers/discover` (CUPS queues + `lpinfo -v` USB devices + mDNS) · `POST /api/printers {backend, queue|uri}` · `POST /api/printers/cups-setup {deviceUri, ppd|model}` (runs `lpadmin -p … -E -v … -m …` when the station has rights; otherwise returns the exact command) · `GET /api/printers/:id/options` (live driver options) · `POST /api/printers/:id/test` · `POST /api/printers/:id/calibration-page {profileId}` · `GET/POST/PUT/DELETE /api/media-profiles[/:id]` · `POST /api/media-profiles/import` · `GET /api/media-profiles/:id/export` · `GET /api/preview/:attendeeId.png?template=` · `GET/PUT /api/settings` · `GET/PUT /api/templates/:id`
On-site software integration (header `X-Api-Key`):
`POST /api/v1/print` (attendee fields inline or by code — upserts then prints) · `POST /api/v1/attendees/bulk` · `GET /api/v1/attendees/:code` · outbound webhook `POST <webhookUrl>` with `{type:'checkin'|'printed'|'registered', attendee, at}` signed `X-Orbit-Signature: sha256=<hmac>`.
Realtime: `GET /api/events` (Server-Sent Events: job updates, printer status, stats) — SSE keeps the kiosk light (no WS dependency).

## Budgets (on the Tab 4 8 Plus)

Check-in search keystroke → results < 50 ms (in-memory index of up to 20k attendees). Tap Print → job accepted < 300 ms; badge out of the printer < 8 s (printer first page ~7.8 s cold). Render + encode A6 @ 300 dpi < 400 ms in Node on the tablet (Termux), < 600 ms in the browser worker. Kiosk initial JS < 80 KB gzip (font + renderer lazy-loaded for preview).

## Testing & deployment notes for the USB BP2310 (all builders: read this)

- **Tests for the `cups` backend** must not need a real CUPS: ship `station/test/fake-cups/` shell shims (`lp`, `lpstat`, `lpoptions`, `lpinfo`, `lpadmin`) put first on `PATH` in tests. They should emulate a Pantum BP2310 USB queue: `lpinfo -v` prints `direct usb://Pantum/BP2310%20Series?serial=TEST123`, and `lpoptions -p Pantum_BP2310 -l` prints realistic PPD options, e.g. `PageSize/Media Size: *A4 A5 A6 B5 Letter Legal Custom.WIDTHxHEIGHT`, `MediaType/Paper Type: *Plain Thick Thin Transparency Label Envelope Card`, `InputSlot/Paper Source: *Auto Tray1 Manual`, `Resolution/Resolution: *600dpi 1200dpi`, `TonerDarkness/Toner Darkness: 1 2 *3 4 5`, `TonerSave/Toner Save: *Off On`. `lp` copies the PDF plus its options to a spool dir and prints `request id is Pantum_BP2310-42 (1 file(s))`. The end-to-end run must use this backend (the real setup) as well as the fake IPP printer.
- **Deployment guide order** (`badges/deploy/README.md`), honest about what is verified:
  1. **Recommended for the USB BP2310 — a small x86 box as the "station"** (any used x86 mini PC/thin client, no screen, can sit under the desk): Ubuntu/Debian + CUPS + Pantum's official Linux driver (x86 confirmed), printer on USB, the box runs the station and its own Wi-Fi hotspot or sits on a travel router; the tablet is the kiosk over Wi-Fi. Silent printing with every driver setting (paper type, size, tray, darkness). Give exact install commands, `lpadmin` example, and a systemd unit + `setup-station.sh`.
  2. **Tablet-only, to TEST on the real hardware first:** (a) stock Android + USB-OTG cable to the printer + Pantum's Android app / Mopria print service, using the kiosk's `dialog` print path — works only if the Android print plugin supports this USB printer; give a 5-minute test procedure. (b) Orbit OS / Linux on the tablet or a Raspberry Pi with CUPS: needs an arm64 Pantum driver (check Pantum's current Linux package for an arm64 .deb) or the x86 filter under box64 (experimental). Termux on Android cannot reach a USB printer through CUPS, so Termux is only useful for the `ipp`/virtual backends — say so.
  3. Network printers in future (any Wi-Fi Mopria/AirPrint model, incl. Pantum BP2310W) → `ipp` backend, no driver needed.
- **Kiosk staff UI** must include: Printer setup (backend, queue/URI, detected USB device + IEEE-1284 command set, live driver options), **Media profiles editor** (all profile fields; dropdowns populated from the driver's live options; custom size in mm), **Calibration** (print calibration page → enter measured offsets → reprint), and per-event default profile.

## Integration with the agency's CUSTOM on-site software (they own it and can add anything)

The agency's registration/on-site software is their own code, so we define a clean contract they implement on their
side, and keep the station the print + check-in authority at the venue. Key network fact: the station usually sits on
the venue LAN behind NAT, so a cloud server cannot call it directly. Therefore every flow works **outbound from the
station** by default, with direct calls as an option when both are on the same network.

1. **Attendee sync — pull (default, NAT-safe).** Settings: `sourceUrl`, `sourceToken`. The station polls every 30 s
   (and on staff "Sync now"): `GET {sourceUrl}/orbit/attendees?updated_since=<iso>&cursor=<opaque>&limit=500` with
   `Authorization: Bearer <sourceToken>` → `{ items: Attendee[], next_cursor?: string, server_time: iso }`
   (Attendee = `{code, first, last, company?, title?, category?, email?, phone?, extra?: object, deleted?: boolean}`).
   Upsert by `code`, soft-delete when `deleted`. Offline-safe: keeps the last good list.
2. **Attendee sync — push (when the station is reachable).** `POST /api/v1/attendees/bulk` (X-Api-Key) with the same
   shape; idempotent by `code`.
3. **Print requests from their software.** (a) Same LAN: `POST /api/v1/print {code | attendee, template?, profileId?, copies?, requestId}`
   — `requestId` makes it idempotent (a retry never prints twice). CORS allowlist setting for their web app's origin.
   (b) Cloud / different network: the station also polls `GET {sourceUrl}/orbit/print-requests?after=<cursor>` →
   `{ items: [{requestId, code | attendee, template?, profileId?, copies?}], next_cursor }` and acknowledges each via the
   outbound webhook `print.done` / `print.failed` with the same `requestId`. (c) Later: relay through the Orbit hub.
4. **Events back to their software (webhooks).** `POST {webhookUrl}` JSON `{id, type, at, station, attendee, job?, requestId?}`
   with types `checkin`, `registered` (walk-up), `print.queued`, `print.done`, `print.failed`, `attendee.updated`
   (typo fixes at the kiosk). Header `X-Orbit-Signature: t=<unix>,v1=<hex hmac_sha256(secret, t + "." + body)>`
   (timestamp prevents replay; receivers reject > 5 min skew). At-least-once delivery from a persisted outbox with
   exponential retry; receivers dedupe by `id`.
5. **Deep links** for their staff screens: `http://<station>:7300/#/staff/attendee/<code>` and
   `#/print?code=<code>&template=<id>` (staff PIN still required).
6. **The agency's software is Node + React**, so integration ships as drop-in packages, Node/React first:
   - `@orbit/badge-client` — zero-dependency TypeScript client for the station v1 API (works in Node and the browser).
   - `@orbit/badge-node` — for their Node backend: Express **and** Fastify middleware that verifies + parses webhooks
     (`orbitWebhook({secret, onEvent})` with replay protection and dedupe hook), and route helpers that implement the two
     pull endpoints from their own data source (`orbitAttendeesHandler(async ({updatedSince, cursor, limit}) => …)`,
     `orbitPrintRequestsHandler(...)`), with typed payloads.
   - `@orbit/badge-react` — React components/hooks for their staff UI: `<PrintBadgeButton code=… />` (queues a print via
     their backend → print-requests pull, or direct to a LAN station; shows queued/printing/done/failed live),
     `<BadgePreview attendee template />` (renders with the same badge-core renderer → identical to the printout),
     `useStationStatus()` (printer online/toner/queue). Built as a small library (Vite library mode), React as a peer dependency.
   Python/PHP/C# webhook snippets are secondary (docs only).
7. **Deliverables in `badges/integration/`** (built after the station API is final): `openapi.yaml` (station v1 API +
   the two endpoints THEY implement + webhook payloads), the three packages above, webhook-verification
   snippets for other languages, a reference "mock on-site software" server implementing the pull contract
   (used by the station's end-to-end tests), and `INTEGRATION.md` — a step-by-step guide written for their developers.

Station settings for this: `sourceUrl`, `sourceToken`, `pullIntervalS`, `printRequestsPull` (on/off), `webhookUrl`,
`webhookSecret`, `corsOrigins[]`. Station tests must cover: pull pagination + `deleted`, print-request pull with
idempotent `requestId`, webhook signature format + retry from outbox after restart.

## NEW: `usb-direct` backend — our own Pantum driver (INTEGRATION LEAD: wire this in)

`badges/driver` (`@orbit/pantum-driver`) is DONE and verified byte-identical to Pantum's official filter (no Pantum
binary needed, any CPU). It makes the **tablet alone** drive the USB BP2310 — this is now the PREFERRED setup:

| Where | How |
|---|---|
| Kiosk on stock Android Chrome | `kiosk/src/lib/usb-direct.ts`: render with badge-core + `encodePantumJob` in a Web Worker → `@orbit/pantum-driver/webusb` (`requestPantumPrinter()` from a tap in Printer setup, `reconnectPantumPrinter()` on load). Needs a **secure context** (HTTPS or localhost) — see driver README for the three options. Print path names: `usb-direct` (kiosk, no station needed), `station`, `dialog`. |
| Station on Linux (Orbit OS on the tablet, Raspberry Pi, any box) | `station/src/printers/usb-direct.ts` PrintBackend using `@orbit/pantum-driver/node` (`/dev/usb/lp*`), 600 dpi, MediaProfile → driver options mapping per the driver README. |

Read `badges/driver/README.md` ("Integrating usb-direct") for the exact API, the MediaProfile mapping (B5 → ISOB5,
custom size minimums 74.8×147.8 mm), and the known limits (one-way stream: job "done" = write complete + port status).
Deployment guide order now: (1) tablet alone + USB-OTG + `usb-direct` (to be validated on the real printer with the
driver's safe first-print procedure), (2) x86 box with CUPS + official driver, (3) `dialog` fallback.
