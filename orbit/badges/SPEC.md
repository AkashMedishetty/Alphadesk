# Orbit Badge Station — spec

On-site badge printing that needs **no laptop**: a Lenovo Tab 4 8 Plus (kiosk) + a Pantum BP2310 (mono laser, Wi-Fi,
Mopria/AirPrint). Works fully offline at the venue; syncs with the Orbit hub and with the agency's existing on-site
software when a network is available.

## Key decision: driverless printing (no Pantum driver)

The BP2310 is Mopria/AirPrint capable, so it speaks **IPP** and accepts **PWG Raster** (`image/pwg-raster`, Mopria)
and/or **Apple Raster** (`image/urf`, AirPrint). Pantum's Linux driver is x86-only in practice, so we never use it.
We render badges ourselves to an 8-bit grayscale bitmap, encode PWG/URF, and send an IPP `Print-Job` over HTTP to
`ipp://<printer>:631/ipp/print`. The format and resolution are chosen from the printer's `Get-Printer-Attributes`
(`document-format-supported`, `pwg-raster-document-resolution-supported`, `urf-supported`).

One renderer (`badges/core`) runs in both the browser (kiosk preview, Android print-dialog path) and Node
(the station, API-triggered prints), so the preview is pixel-identical to what prints.

## Components

| Path | What |
|---|---|
| `badges/core/` | Pure TypeScript, isomorphic (no DOM, no Node APIs in core logic): badge templates (JSON), layout, text shaping via `opentype.js` with a bundled OFL font, QR encoder, scanline rasterizer → `GrayBitmap`, PWG Raster + URF encoders, IPP request/response codec + client (takes a `fetch`), CSV parser. Exhaustive tests including a fake IPP printer. |
| `badges/station/` | Node 22 server (`node:http`, `node:sqlite`, minimal deps so it runs in **Termux on the tablet**, a Raspberry Pi, Orbit OS, a Mac, or next to the hub). Attendees DB, CSV import, check-in, print queue with retries, printer discovery (mDNS `_ipp._tcp` + manual IP), printer status/toner, virtual printer (writes PNGs), REST API + API keys for the existing on-site software, outbound webhooks, Orbit hub link (pairs as a helper device with capability `badge-print`), serves the kiosk PWA. Port 7300. |
| `badges/kiosk/` | Svelte 5 PWA, fullscreen on the tablet. Attendee self check-in (search, QR scan via camera `BarcodeDetector` with lazy JS fallback, USB/Bluetooth scanner "keyboard wedge"), walk-up registration, live badge preview, print. Staff mode behind a PIN: CSV import with column mapping, template designer, printer setup + test page + toner, stats, batch pre-print, reprint. Offline-first (IndexedDB cache + queued check-ins). |
| `badges/deploy/` | How to run it: stock Android (Chrome + Termux), Orbit OS service, Raspberry Pi, multi-kiosk venues. |

## Print paths (kiosk chooses automatically, staff can override)

1. **Silent via station** (default): kiosk → `POST /api/print` on the station → render (core) → IPP → printer. No dialogs, ~2–4 s per badge.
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
`printers(id, name, uri, formats JSON, resolutions JSON, last_state, markers JSON, is_default)`
`settings(key, value)` — event name, default template, PIN hash, api keys (hashed), webhook URL, hub link.

## Station REST (JSON, port 7300)

Kiosk/staff (bearer = kiosk token from pairing with PIN; PIN entry for staff mode):
`GET /api/state` · `GET /api/attendees?q=&category=&limit=` · `POST /api/attendees` (walk-up) · `PATCH /api/attendees/:id` · `POST /api/attendees/import` (CSV text + column mapping) · `POST /api/checkin {code|id}` · `POST /api/print {attendeeId, template?, copies?}` · `GET /api/jobs` · `POST /api/jobs/:id/retry` · `GET /api/printers` · `POST /api/printers/discover` · `POST /api/printers {uri}` · `POST /api/printers/:id/test` · `GET /api/preview/:attendeeId.png?template=` · `GET/PUT /api/settings` · `GET/PUT /api/templates/:id`
On-site software integration (header `X-Api-Key`):
`POST /api/v1/print` (attendee fields inline or by code — upserts then prints) · `POST /api/v1/attendees/bulk` · `GET /api/v1/attendees/:code` · outbound webhook `POST <webhookUrl>` with `{type:'checkin'|'printed'|'registered', attendee, at}` signed `X-Orbit-Signature: sha256=<hmac>`.
Realtime: `GET /api/events` (Server-Sent Events: job updates, printer status, stats) — SSE keeps the kiosk light (no WS dependency).

## Budgets (on the Tab 4 8 Plus)

Check-in search keystroke → results < 50 ms (in-memory index of up to 20k attendees). Tap Print → job accepted < 300 ms; badge out of the printer < 8 s (printer first page ~7.8 s cold). Render + encode A6 @ 300 dpi < 400 ms in Node on the tablet (Termux), < 600 ms in the browser worker. Kiosk initial JS < 80 KB gzip (font + renderer lazy-loaded for preview).
