# Orbit

Orbit is an AI-first control center for someone running many things at once. We built it first for an
events agency. You type, or say, one line in the command bar, such as *"remind me to call the florist at 4pm"*,
*"what's blocked on the Sharma wedding?"* or *"draft a WhatsApp to the caterer"*. A small always-on **hub**
plans the work and does it. Anything that leaves the building (messages, emails, calendar writes, commands on
your computers, paid agent sessions) waits as an **approval** until a person taps Send.

The same fast **client** runs on every screen: an old Android tablet, iPhone, iPad, Mac or Windows. Desktop
**helpers** let the hub reach your computers. **Orbit OS** is a minimal Linux kiosk that boots straight into the
client.

![Now on the tablet (960×600)](docs/screenshots/now-tablet-landscape.png)

| | |
|---|---|
| ![Command result](docs/screenshots/command-result.png) | ![Approvals](docs/screenshots/approvals.png) |
| ![Day-of mode](docs/screenshots/event-dayof.png) | ![Agent session live log](docs/screenshots/sessions-live.png) |
| ![Inbox](docs/screenshots/inbox.png) | ![Light theme](docs/screenshots/now-tablet-landscape-light.png) |
| ![Tablet portrait](docs/screenshots/now-tablet-portrait.png) | ![Phone](docs/screenshots/phone-now.png) |

Desktop layout: [docs/screenshots/desktop-now.png](docs/screenshots/desktop-now.png). These screenshots are of
the real hub running in demo mode with mock AI.

## What works today (honest scope)

| Area | Status |
|---|---|
| **Hub** (Node 22, Fastify, SQLite) | Works and is tested (156 tests). Includes REST + WebSocket sync, first-run setup, device pairing, roles, approvals, reminders with repeats, run-sheet heads-ups, web push, the helper bridge and demo data. |
| **AI** | **Claude mode** (when `ANTHROPIC_API_KEY` is set): a streaming tool loop with 21 tools, a cost meter and a monthly budget cap. **Demo mode** (no key): a deterministic planner with the same tools, so the product works offline. Claude mode has only been run against scripted fakes, never against the live API. |
| **Agent sessions** | Long-running Claude Managed Agents sessions (a beta API) with a live log. Without agent config, you get a simulated session. |
| **WhatsApp / Gmail / Calendar** | Code for the WhatsApp Business Cloud API, Gmail and Google Calendar, including signed webhooks, inbox polling and delivery ticks. It is tested with mocked HTTP only, because no credentials were available. With no credentials configured, approved sends are saved in the inbox as *"(not sent — integration not configured)"*. Personal WhatsApp is deliberately **not** automated: see [docs/integrations.md](docs/integrations.md). |
| **Client** (Svelte 5 PWA) | Has 10 screens, ⌘K / `/` / voice command bar, offline snapshot cache, service worker and push. Phone, tablet and desktop layouts. Initial JS is 43 KB gzip. |
| **Desktop helper** | Connects macOS, Windows and Linux computers. Actions: notify, clipboard, open URL, status, remote desktop through Sunshine/Moonlight, and **opt-in** run-command (no shell, with an allowlist). Only the Linux code paths have run for real. |
| **Orbit OS** | A postmarketOS package (cage + cog kiosk, zram, CPU tuning) and a Debian/Pi setup script. It has **not been tested on real hardware**. Port status for the Lenovo Tab 4 8 Plus (msm8953) needs checking first; see [os/README.md](os/README.md). The Android kiosk route in [os/android-fallback.md](os/android-fallback.md) works today. |
| **Badge station** | Printing on a USB Pantum BP2310 from the tablet, with a 3D-printed mount. It is a separate track under [`badges/`](badges/SPEC.md) and is still being integrated. |

Not in scope: content creation, an iOS/Android native app (the PWA covers it), or multiple tenants.

## Quickstart

You need Node ≥ 22.5. No global tools are required.

```bash
npm run install:all          # hub + client + helper dependencies
npm run dev                  # hub :8787 (demo data, mock AI) + client :5173 with hot reload
```

Open **http://localhost:5173** and choose **Set up this hub**. The setup secret is printed in the hub's
output. You can set your own with `ORBIT_SETUP_SECRET=…`.

| Goal | Command |
|---|---|
| Demo without a hub (fake data in the browser) | `npm --prefix client run build && npm --prefix client run preview`, then open `http://localhost:8802/?demo` |
| Production-style single process (hub serves `client/dist`) | `npm start` → http://localhost:8787 |
| Same, with seeded demo data | `npm run demo` |
| Real Claude | `ANTHROPIC_API_KEY=… npm start` (optional: `ORBIT_MODEL`, `ORBIT_EFFORT`, `ORBIT_MONTHLY_BUDGET_USD`; see [hub/src/ai/README.md](hub/src/ai/README.md)) |
| All checks | `npm run check && npm test && npm run build` |

Deploying on a $5 VPS (systemd + Caddy), backups and every environment variable:
[hub/README.md](hub/README.md) and [hub/.env.example](hub/.env.example).

### Pairing more devices

1. On the new device, open the hub URL and choose **Pair with code**.
2. A 6-digit code appears on your devices that are already signed in (as a notice, and under **Devices → Pair
   new device**) and on the hub console. **The code is never shown to the device asking to pair.**
3. Type the code on the new device. Codes expire after 10 minutes and lock after 5 wrong tries.

Roles: **owner** can do everything; **member** can do everything except approve commands on devices and paid
agent sessions; **viewer** is read-only.

### Desktop helper (Mac / Windows / Linux)

```bash
cd helper
node bin/orbit-helper.mjs pair --hub https://your-hub --name "Akash's MacBook"   # asks for the code
node bin/orbit-helper.mjs install-service                                        # start at login
node bin/orbit-helper.mjs config set allowRun true                               # optional: allow approved commands
```

Details are in [helper/README.md](helper/README.md).

### Orbit OS / kiosk

* Any Debian, Ubuntu or Raspberry Pi OS box: `sudo os/generic/setup-kiosk.sh --url https://your-hub`
* postmarketOS (tablet): `os/pmaports/orbit-kiosk`. Read [os/README.md](os/README.md) first. It includes a status
  table covering DRM/Netflix limits, bootloader-unlock risks and what "faster than an A16" can realistically mean.
* Stock Android: install the PWA and pin the screen, following [os/android-fallback.md](os/android-fallback.md).

## Architecture

```
  Tablet (Orbit OS / Android)   iPhone / iPad    Mac / Windows browser
        │  PWA client (Svelte 5, 43 KB gz, cached snapshot, service worker)
        └───────────────┬──────────────┬──────────────┘
                        │ HTTPS REST + WebSocket /ws (bearer token per device)
┌───────────────────────▼──────────────────────────────────────────────────────────┐
│ HUB  (one Node 22 process · Fastify · node:sqlite WAL · $5 VPS or a mini PC)     │
│                                                                                  │
│  core/  auth+pairing · store (sync to every client) · bus (streams command text) │
│         approvals ◄── the only path to the outside world ──► executors           │
│         scheduler (reminders, run-sheet heads-ups) · web push · helper bridge    │
│                                                                                  │
│  ai/    orchestrator: Claude tool loop  ─or─  mock planner (no API key)          │
│         21 tools · inbound triage · cost meter · Managed Agents sessions         │
│                                                                                  │
│  integrations/  WhatsApp Cloud API (+ signed webhook) · Gmail · Google Calendar  │
└───────┬────────────────────────────┬──────────────────────────────┬──────────────┘
        │ WS (kind=helper)           │ HTTPS                        │ HTTPS
┌───────▼────────┐          ┌────────▼─────────┐           ┌────────▼───────────┐
│ desktop helper │          │ Anthropic API    │           │ Meta / Google APIs │
│ notify, clip,  │          │ (Claude, Managed │           │                    │
│ open, run*, RD │          │  Agents)         │           │                    │
└────────────────┘          └──────────────────┘           └────────────────────┘
```

The hub starts in this order (`hub/src/index.ts` → `core/app.ts`): config → store → context → integrations →
orchestrator (and inbound messages are wired to AI triage) → default approval executors → HTTP, webhooks, static
client and WebSocket → integrations start → scheduler → listen. The wire types live in
[shared/protocol.ts](shared/protocol.ts), and the seam between modules is
[hub/src/context.ts](hub/src/context.ts). The build contract is [SPEC.md](SPEC.md).

## Safety model: the agent prepares, a human sends

* The AI's tools can **read** anything and can **change Orbit's own data** (reminders, run-sheet, notes). For
  anything outward-facing, a tool can only create a **pending approval**. That covers WhatsApp and email
  messages, calendar writes, running a command on a computer, deleting records and starting a paid agent
  session.
* An approval shows exactly what will happen, the recipient and an **editable** message. Only the approval
  executor sends, and it sends your edited text. Run-command and delete approvals need a second confirming tap.
  Unanswered approvals expire after 7 days.
* Device commands also have to be enabled on the computer itself (`allowRun`, plus an optional allowlist). They
  run without a shell and have time and output limits.
* Each device has its own token, stored on the hub as a SHA-256 hash, and you can revoke one device without
  touching the others. Secrets come only from env or the data dir, are scrubbed from logs, and are never sent
  to clients. The WhatsApp webhook verifies Meta's HMAC signature.
* Inbound messages are **triaged** (label + draft reply). A draft is again just an approval.

## Costs

* **Hub:** a $5/month VPS or any always-on machine. SQLite needs no database server.
* **Claude:** pay per token. A typical command is a few cents with `claude-opus-5-5` at the default `medium`
  effort. Triage uses one cheap `low`-effort call. Spend is tracked per month (`kv ai.spend.YYYY-MM`), and new
  commands are refused once `ORBIT_MONTHLY_BUDGET_USD` is reached. Demo mode costs nothing.
* **Managed Agents** (beta): billed for session runtime plus tokens. Starting a session always needs approval.
* **WhatsApp Business Cloud API:** Meta's per-conversation pricing. Messages sent outside the 24-hour window
  need approved templates.
* **Google APIs:** free at this volume.

## Performance (target: 2017 Snapdragon 625 tablet)

Measured with `scripts/perf.cjs`: headless Chromium, **6× CPU throttle**, at 960×600 and 600×960 with
deviceScaleFactor 2, against the real hub.

| Metric | Budget | Measured (median · max) |
|---|---|---|
| Command sent → "on it" card visible | < 300 ms | 38–41 ms · 80 ms |
| `POST /api/command` ack | < 100 ms | 3.5 ms server-side (4.4 ms in page) · 24 ms |
| Route switch Now → Events → Inbox | < 50 ms touch response | 30–46 ms · 69 ms (57–68 ms right after a cold reload) |
| Initial JS (gzip) | < 60 KB | 43.1 KB |
| First render after reload, from cached snapshot | < 1 s | 232–262 ms, painted before the WebSocket opens |

The top-level screens stay mounted once visited and are pre-mounted when the browser is idle, so switching tabs
only toggles visibility.

## Repository map and docs

| Path | What |
|---|---|
| [hub/](hub/README.md) | Hub server: run, env, deploy, backups |
| [hub/src/ai/](hub/src/ai/README.md) | Orchestrator, tools, Managed Agents setup |
| [docs/integrations.md](docs/integrations.md) | WhatsApp, Gmail and Calendar setup and troubleshooting |
| [client/](client/) | Svelte 5 PWA |
| [helper/](helper/README.md) | Desktop helper |
| [os/](os/README.md) | Orbit OS kiosk, [Android fallback](os/android-fallback.md), [Waydroid](os/waydroid.md) |
| [badges/](badges/SPEC.md) | Badge station (Pantum BP2310 + Lenovo tablet) |
| `scripts/` | `dev.mjs` (hub + client), `e2e.cjs` (full-system browser test), `perf.cjs`, `screenshots.cjs` |

The full-system end-to-end test needs a fresh hub with demo data and mock AI:

```bash
ORBIT_DEMO=1 ORBIT_DATA_DIR=$(mktemp -d) ORBIT_SETUP_SECRET=test PORT=8810 npm --prefix hub start &
ORBIT_URL=http://localhost:8810 ORBIT_TOKEN_OUT=/tmp/orbit.token npm run e2e
ORBIT_URL=http://localhost:8810 ORBIT_TOKEN_FILE=/tmp/orbit.token npm run perf
```

The test walks through first-run setup, a reminder, a WhatsApp draft that is edited and approved, a simulation
session with a live log, Day-of mode, Devices, and a real desktop helper pairing and running notify and status.
