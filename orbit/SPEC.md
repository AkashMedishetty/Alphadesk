# Orbit — build spec (for contributors and agents)

Orbit is an AI-native control center for a person juggling many things (built first for an events agency).
A small always-on **hub** does the thinking, building, messaging and scheduling; every device (old Android
tablet, iPhone, Mac, Windows, and later Orbit OS) runs the same fast **client** onto it. Desktop **helpers**
let the hub reach your computers. **Orbit OS** is a minimal Linux image that boots straight into the client.

## Layout and ownership

| Path | Owner | What |
|---|---|---|
| `shared/protocol.ts` | everyone (change = cross-team) | Wire types, WS messages, REST list |
| `hub/src/context.ts` | everyone (change = cross-team) | Seam between hub core and plug-in modules |
| `hub/src/core/**`, `hub/src/index.ts`, `hub/src/util/**` | hub-core | HTTP, WS, SQLite store, auth/pairing, approvals, scheduler, push, helpers bridge, static client serving |
| `hub/src/ai/**` | ai | Claude orchestrator (command bar), tools, triage, Managed Agents sessions, mock AI |
| `hub/src/integrations/**` | integrations | WhatsApp Business Cloud API, Gmail, Google Calendar, IMAP/SMTP mail, webhooks |
| `client/**` | client | Svelte 5 + Vite PWA, the UI |
| `helper/**` | helper | Node desktop helper for macOS / Windows / Linux |
| `os/**` | os | Orbit OS image (postmarketOS-based kiosk), Android fallback kiosk notes |

Do not edit files owned by another area; if you need a contract change, make the smallest additive
change to `shared/protocol.ts` / `hub/src/context.ts` and say so in your report.

## Stack (already installed — do not add dependencies unless unavoidable, and then only pure-JS ones)

- Node 22, TypeScript run directly with `tsx` (no build step for hub/helper). ESM everywhere (`"type":"module"`), import local TS with explicit `.ts` extensions (`allowImportingTsExtensions` + `noEmit`).
- Hub: `fastify` 5, `@fastify/static`, `@fastify/cors`, `ws`, `web-push`, `@anthropic-ai/sdk`, `zod`; DB = built-in `node:sqlite` (`DatabaseSync`). Tests: `vitest`.
- Client: `svelte` 5 (runes), `vite`, `typescript`, `svelte-check`. No UI framework, no icon font: inline SVG icons, hand-written CSS.
- Helper: `ws`, `tsx`. OS-native commands via `child_process` (pbcopy/pbpaste/osascript, PowerShell, xclip/notify-send).

## Runtime modes

- **Mock AI** when `ANTHROPIC_API_KEY` is absent: the orchestrator uses a deterministic rule-based planner so the whole product (reminders, events, approvals, sessions with simulated progress) is demoable and testable offline. `hello.mockAI` tells the UI to show a small "demo mode" pill.
- **Integrations** are each enabled only when their env config exists; otherwise they report `enabled:false` and the UI shows "Connect" hints. Approved WhatsApp/email sends with no integration configured are recorded as outbound inbox messages marked "(not sent — integration not configured)".

## Env (hub)

`PORT` (8787) · `ORBIT_DATA_DIR` (./data) · `ORBIT_PUBLIC_URL` · `TZ` · `ORBIT_SETUP_SECRET` (required for first-run bootstrap; dev default printed to console) · `ANTHROPIC_API_KEY` · `ORBIT_MODEL` (claude-opus-5-5) · `ORBIT_MANAGED_AGENT_ID` · `ORBIT_MANAGED_ENV_ID` · `ORBIT_MONTHLY_BUDGET_USD` · `WHATSAPP_TOKEN` · `WHATSAPP_PHONE_NUMBER_ID` · `WHATSAPP_VERIFY_TOKEN` · `WHATSAPP_APP_SECRET` · `WHATSAPP_ALLOW_UNSIGNED` (dev only) · `GOOGLE_CLIENT_ID` · `GOOGLE_CLIENT_SECRET` · `GOOGLE_REFRESH_TOKEN` · `GOOGLE_CALENDAR_ID` · `ORBIT_MAIL_IMAP_HOST/PORT/USER/PASS/TLS` · `ORBIT_MAIL_SMTP_HOST/PORT/USER/PASS` · `ORBIT_MAIL_FROM`

## Boot order (hub/src/index.ts)

1. load config → open store → build `ctx` with `integrations: {}`
2. `const integ = createIntegrations(ctx); ctx.integrations = integ.registry` (mutate in place)
3. `const ai = createOrchestrator(ctx)`
4. fastify: core routes + `integ.routes(app)`, WS, static client (`client/dist`) with SPA fallback
5. `integ.start()`, scheduler start, listen.

## Hard rules

1. **The agent prepares, a human sends.** WhatsApp/email to anyone, calendar writes, acting on a device (run, open a URL, set or read its clipboard, remote desktop), changing a vendor's phone/email, deleting, and starting or resuming paid agent sessions go through `ctx.approvals.request(...)`. Only the approval executor performs them. An owner's own tap in the UI is itself the human decision for device actions other than `run` and for deletes; anyone else's request (a member, the AI) becomes an approval. Cancelling a command withdraws its pending approvals.
2. **Ack fast.** `POST /api/command` returns the queued Command in < 100 ms; all AI work is async and streamed (`command.delta`, `upsert commands`).
3. **Secrets** only from env / data dir, never logged, never sent to clients.
4. **Auth** on every `/api` route and the WS except health, pair/start, pair/complete, bootstrap, and the WhatsApp webhook (which requires a valid signature; without `WHATSAPP_APP_SECRET` it refuses POSTs unless `WHATSAPP_ALLOW_UNSIGNED=1`). The check uses the matched route, never the raw URL (deny by default). Tokens stored hashed (sha256), never in URLs (WS: header or one-time ticket). Public endpoints are rate-limited per client and globally; pairing codes go only to owner devices.
5. Times stored ISO-8601 UTC; displayed in the user's timezone.

## Performance budget (the client runs on a 2017 Snapdragon 625 tablet, 3 GB RAM, Chrome/WebView or WPE)

| Metric | Budget |
|---|---|
| Touch → visual response | < 50 ms (CSS `:active` states, optimistic updates) |
| Command bar focus | instant: always mounted, global hotkey `/` or `⌘K` |
| Command sent → visible "on it" | < 300 ms (optimistic Command card before server ack) |
| Steady frame rate | 60 fps — animate only `transform`/`opacity`; no `backdrop-filter`, no big box-shadows on scrolling lists, no layout thrash |
| JS shipped (gzip) | < 60 KB initial |
| First paint after reload (cached) | < 1 s; service worker caches the app shell; snapshot cached in IndexedDB/localStorage and rendered before the WS connects |
| Long lists | windowed or capped (e.g. last 100) |
