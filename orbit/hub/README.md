# Orbit hub

The always-on brain of Orbit: HTTP + WebSocket API, SQLite store, auth & device pairing,
approvals, reminders/scheduler, Web Push, the desktop-helper bridge, and static hosting of the
client. Runs happily on a $5 VPS, a Raspberry Pi, or your Mac.

- Node 22, TypeScript run directly with `tsx` (no build step), `node:sqlite` (no native deps).
- Plug-in modules: `src/ai` (Claude orchestrator, mock AI when no key) and `src/integrations`
  (WhatsApp, Gmail, Calendar, IMAP/SMTP mail). Both talk to core only through `src/context.ts`.

## Run

```bash
cd hub
npm install
cp .env.example .env        # optional; every value has a sensible default for dev
ORBIT_DEMO=1 npm run dev    # http://localhost:8787 — seeds demo agency data on first run
```

With no `ORBIT_SETUP_SECRET` set (and `NODE_ENV` not `production`) the hub prints a one-off dev
setup secret on start. Open the client, choose **Set up this hub**, and enter it.

Build the client once so the hub can serve it (`cd ../client && npm run build`); until then `/`
shows a hint page. During client development run Vite separately — CORS is open for dev.

| Script | What |
|---|---|
| `npm run dev` | watch mode |
| `npm start` | production start |
| `npm run seed [-- --force]` | insert demo data into `ORBIT_DATA_DIR` (only if empty unless `--force`) |
| `npm test` | vitest (uses temp data dirs, port 8801 for WebSocket tests) |
| `npm run typecheck` | `tsc --noEmit` |

## Environment

See [`.env.example`](./.env.example). Summary:

| Var | Default | Notes |
|---|---|---|
| `PORT` | 8787 | |
| `ORBIT_DATA_DIR` | `./data` | `orbit.db` (SQLite, WAL) + `vapid.json` (Web Push keys, generated) |
| `ORBIT_PUBLIC_URL` | `http://localhost:$PORT` | your HTTPS URL in production |
| `TZ` | `Asia/Kolkata` | repeat rules ("weekdays 9:30") are evaluated in this zone |
| `ORBIT_SETUP_SECRET` | dev: random, printed | **required in production** for first-run bootstrap |
| `ORBIT_DEMO` | off | `1` seeds demo data when the DB has no events |
| `ORBIT_LOG_LEVEL` | info | |
| `ANTHROPIC_API_KEY` | — | absent → mock AI ("demo mode" pill in the UI) |
| `ORBIT_MODEL` | `claude-opus-5-5` | |
| `ORBIT_MANAGED_AGENT_ID`, `ORBIT_MANAGED_ENV_ID` | — | long-running agent sessions |
| `ORBIT_MONTHLY_BUDGET_USD` | — | soft cap for AI spend |
| `WHATSAPP_*`, `GOOGLE_*` | — | each integration enables itself when configured |
| `ORBIT_MAIL_*` | — | IMAP/SMTP mail (or set it up on the tablet: Mail app; see `docs/integrations.md`) |

Secrets are only read from env / the data dir; they are never logged or sent to clients.

## Devices, pairing and roles

1. **Bootstrap (once).** The first device calls `POST /api/bootstrap` with the setup secret and
   becomes the **owner**. Any demo data seeded before that is assigned to the owner.
2. **Pair more devices.** A new device calls `POST /api/pair/start {name, kind, platform}`.
   The hub shows a 6-digit code as an urgent notice (and push) on every paired device and prints
   it on the hub console. The code is **not** returned to the new device — you type it there,
   which `POST /api/pair/complete` exchanges for a device token. Codes expire after 10 minutes
   and lock after 5 wrong tries.
3. **Tokens** are random 256-bit bearer tokens, stored only as SHA-256 hashes. REST uses
   `Authorization: Bearer <token>`. The WebSocket takes the same header (helpers) or a one-time `?ticket=` from `POST /api/ws/ticket` (browsers); `?token=` is still accepted for older badge stations but should not be used.
4. **Roles.** Paired devices belong to the owner. To give a teammate access, create a user
   (`POST /api/users {name, role}`) and move their device to it (`PATCH /api/devices/:id {userId}`).
   - `owner` — everything.
   - `member` — everything except approving `agent_session` and `run_on_device`.
   - `viewer` — read-only (can still subscribe to push).
   Revoke a device with `DELETE /api/devices/:id`.

Desktop helpers pair the same way with `kind: "helper"`; they then keep a WebSocket open and the
hub can ask them to notify, open URLs, sync the clipboard, or (after a human approves) run a
command.

## How core works (for module authors)

- **Store** — one SQLite table per synced collection (JSON documents, id = time-sortable ULID).
  Every `put`/`patch`/`remove` broadcasts `upsert`/`remove` to UI clients.
- **Bus** — `commandDelta` streams answer text to clients immediately and persists it on a 250 ms
  throttle (flushed before any step/state change). `sessionLog` persists log lines, forwards them to
  clients that sent `subscribe.session`, and keeps `session.recent` (last 6 lines) current.
- **Approvals** — `request()` creates a pending approval + notice + push. Only
  `POST /api/approvals/:id/decide` runs the registered executor (state → `executed`/`failed` with
  `result`). Pending approvals expire after 7 days. Core provides executors for `agent_session`,
  `run_on_device` and `delete` unless a module registers its own.
- **Scheduler** (every 15 s) — fires due reminders as urgent notices + push and rolls repeating
  ones forward; for `live` events sends a heads-up 10 minutes before each run-sheet item (delays
  included); expires old approvals.
- **Commands** — `POST /api/command` stores a queued command, responds immediately, and calls
  `orchestrator.run()` after the response is flushed.
- **WebSocket** — on connect: `hello` (with `mockAI`) then `snapshot` (last 100 commands,
  200 notices, 500 inbox messages; everything else in full). `ping` → `pong`.

## Deploy on a $5 VPS (Ubuntu/Debian, systemd + Caddy)

Point a DNS record (e.g. `orbit.example.com`) at the server first.

```bash
# 1. Node 22 + Caddy
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt-get install -y nodejs caddy git

# 2. App user + code
sudo useradd --system --create-home --home-dir /opt/orbit orbit
sudo -u orbit git clone <your-orbit-repo> /opt/orbit/app
cd /opt/orbit/app/hub && sudo -u orbit npm ci
cd /opt/orbit/app/client && sudo -u orbit npm ci && sudo -u orbit npm run build

# 3. Config (root-owned, readable by the service only)
sudo install -o root -g orbit -m 640 /dev/null /etc/orbit.env
sudoedit /etc/orbit.env   # NODE_ENV=production, PORT=8787, ORBIT_DATA_DIR=/opt/orbit/data,
                          # ORBIT_PUBLIC_URL=https://orbit.example.com, ORBIT_SETUP_SECRET=..., keys...
```

`/etc/systemd/system/orbit.service`:

```ini
[Unit]
Description=Orbit hub
After=network-online.target
Wants=network-online.target

[Service]
User=orbit
Group=orbit
WorkingDirectory=/opt/orbit/app/hub
EnvironmentFile=/etc/orbit.env
ExecStart=/usr/bin/npx tsx --disable-warning=ExperimentalWarning src/index.ts
Restart=always
RestartSec=3
# hardening
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=/opt/orbit/data
PrivateTmp=true
MemoryMax=400M

[Install]
WantedBy=multi-user.target
```

```bash
sudo mkdir -p /opt/orbit/data && sudo chown orbit:orbit /opt/orbit/data
sudo systemctl daemon-reload && sudo systemctl enable --now orbit
journalctl -u orbit -f      # pairing codes are printed here too
```

`/etc/caddy/Caddyfile` — Caddy obtains and renews the TLS certificate automatically and proxies
WebSockets out of the box:

```caddy
orbit.example.com {
	encode zstd gzip
	reverse_proxy 127.0.0.1:8787
}
```

```bash
sudo systemctl reload caddy
```

Then open `https://orbit.example.com` on your main device and bootstrap with `ORBIT_SETUP_SECRET`.
Web Push requires HTTPS (Caddy provides it). Keep the hub bound behind Caddy: set a firewall
(`ufw allow 80,443/tcp; ufw allow OpenSSH; ufw enable`) so port 8787 is not public.

**Backups:** the whole state is `ORBIT_DATA_DIR`. Use SQLite's online backup so WAL is consistent:
`sqlite3 /opt/orbit/data/orbit.db ".backup '/opt/orbit/backup/orbit-$(date +%F).db'"` from a daily
timer, and copy `vapid.json` once (losing it invalidates push subscriptions).

**Updating:** `git pull`, `npm ci` in `hub/` and `client/`, `npm run build` in `client/`,
`sudo systemctl restart orbit`. Clients reconnect automatically and resync from the snapshot.
