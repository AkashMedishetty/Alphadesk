# Orbit helper

A small Node process that connects one of your computers (macOS, Windows, Linux) to your Orbit hub,
so the tablet / phone / command bar can reach it: notifications, a shared clipboard, opening links,
"wake up remote desktop", status on the device card, and (only if you allow it on that computer)
running commands that a human approved in Orbit.

```
tablet / phone ──► hub ──WebSocket──► orbit-helper on your Mac / PC
                     ▲                    │ notify · clipboard · open_url · status
                     └── helper.status ◄──┘ remote_desktop (Sunshine) · run (opt-in, approved)
```

## Install

Requires Node 22+.

```bash
cd orbit/helper
npm install                 # once (ws, tsx)
npm link                    # optional: puts `orbit-helper` on your PATH
# without npm link, use:   node bin/orbit-helper.mjs <command>
```

## Pair

```bash
orbit-helper pair --hub https://orbit.example.com --name "Akash's MacBook"
```

1. The helper calls `POST /api/pair/start` (kind `helper`, platform from `os.platform()`).
2. The hub shows a **6-digit code** as an urgent notice on your already-paired devices (and on the hub console).
3. Type that code into the terminal. Wrong codes can be retried; the hub locks the pairing after 5 attempts.
4. The device token is stored in the config file with mode `600`:

| OS | Config file |
|---|---|
| macOS / Linux | `~/.config/orbit/helper.json` (honours `$XDG_CONFIG_HOME`) |
| Windows | `%APPDATA%\Orbit\helper.json` |

Override with `ORBIT_HELPER_CONFIG=/path/helper.json`. Re-pairing keeps your local safety settings.
Non-interactive: `--code 123456`.

## Run

```bash
orbit-helper run              # foreground, Ctrl-C to stop (graceful)
orbit-helper install-service  # start at login
orbit-helper install-service --dry-run   # just print what it would write
orbit-helper uninstall-service
orbit-helper status           # print what the helper reports, without connecting
```

| OS | install-service writes | Logs |
|---|---|---|
| macOS | `~/Library/LaunchAgents/com.orbit.helper.plist` (RunAtLoad + KeepAlive), loaded with `launchctl bootstrap` | `~/Library/Logs/orbit-helper.log` |
| Windows | `%APPDATA%\Orbit\orbit-helper.vbs` (hidden launcher) + Scheduled Task **Orbit Helper** (`schtasks /SC ONLOGON`) | — (run `orbit-helper run` in a terminal to debug) |
| Linux | `~/.config/systemd/user/orbit-helper.service` (`Restart=always`), `systemctl --user enable --now` | `journalctl --user -u orbit-helper -f` |

If Task Scheduler is blocked by policy on Windows: `Win+R → shell:startup` and drop a shortcut to the `.vbs` there.
On Linux, clipboard and notifications need the session environment:
`systemctl --user import-environment DISPLAY WAYLAND_DISPLAY DBUS_SESSION_BUS_ADDRESS`.

## What it does

| Action (from hub) | macOS | Windows | Linux |
|---|---|---|---|
| `notify` | `osascript display notification` (text passed as argv) | WinRT toast via PowerShell (text via env vars), `msg.exe` fallback | `notify-send` |
| `clipboard.get` / `clipboard.set` | `pbpaste` / `pbcopy` | `Get-Clipboard` / `Set-Clipboard` (stdin) | `wl-paste`/`wl-copy`, else `xclip`, else `xsel` |
| `open_url` (**http/https only**) | `open` | `rundll32 url.dll,FileProtocolHandler` | `xdg-open` / `gio open` |
| `status` | `pmset -g batt`, frontmost app (opt-in) | `Get-CimInstance Win32_Battery` | `/sys/class/power_supply` |
| `remote_desktop` | Sunshine: start it if installed, return `moonlight://host` + LAN/Tailscale IPs; otherwise install instructions | same | same |
| `run` | **off by default** — see below | | |

Status (hostname, platform, OS, CPU %, memory %, uptime, battery %, charging, helper version) is sent every
30 s together with the capability list (`notify`, `open_url`, `status`, `remote-desktop`, `clipboard` if
sync is on, `run` if allowed). With `syncClipboard` on, the clipboard is checked every 1.5 s and pushed to
the hub when it changes (not at startup, and never echoing text the hub just set).

The connection reconnects forever with exponential backoff (1 s → 30 s, ±20 % jitter). If the hub rejects
the token (device revoked) it waits 5 minutes between tries and logs "re-pair".

## Security model for `run`

1. **The hub** only sends `run` from the `run_on_device` approval executor — i.e. after a human tapped
   *Approve* on the exact command in Orbit. The AI can propose commands; it cannot run them.
2. **This computer** refuses `run` unless you opted in locally:
   `orbit-helper config set allowRun true` → otherwise the answer is `run disabled on this device`.
   Optionally restrict to specific programs: `orbit-helper config set allowedCommands git,npm,node`.
3. **No shell by default.** The command string is split into words (quotes respected, nothing expanded)
   and executed directly with `execFile`. `ls | wc -l` is refused with a hint; if you want pipes and
   redirects, `orbit-helper config set runShell true` (refused automatically when an allowlist is set).
4. Output is capped at 20 KB per stream (tail kept), runtime at 120 s.

Every child process in the helper is started with an argument array and `shell: false`; hub-provided text
(notification text, clipboard, URLs) is passed as data — argv, stdin or environment — never spliced into
script source. The token is never logged; action arguments (clipboard text, commands) are not logged.

## Config reference

```bash
orbit-helper config                       # show (token redacted)
orbit-helper config set <key> <value>     # restart the helper afterwards
```

| Key | Default | Meaning |
|---|---|---|
| `allowRun` | `false` | accept approved `run` requests |
| `runShell` | `false` | let `run` use `/bin/sh -c` / PowerShell |
| `allowedCommands` | `[]` | comma-separated executable allowlist (empty = any) |
| `syncClipboard` | `false` | push clipboard changes and accept `clipboard.set` (opt-in: clipboards hold passwords and OTPs; the hub keeps the last one 10 min, owner-only) |
| `reportFrontApp` | `false` | include the frontmost app in status (macOS) |
| `statusIntervalS` | `30` | seconds between status reports |
| `deviceName`, `hubUrl` | from pairing | |

## Remote desktop

The fastest way to drive your Mac/PC from the tablet is **Sunshine** (host) + **Moonlight** (tablet):
hardware-encoded, low latency, works on LAN or over Tailscale. `remote_desktop` starts Sunshine if it is
installed and returns the address; it never installs anything itself.

- macOS: `brew install --cask sunshine` · Windows: `winget install LizardByte.Sunshine` · Linux: Flatpak `dev.lizardbyte.app.Sunshine`
- Pair once at `https://localhost:47990` with the PIN Moonlight shows.

## Development

```bash
npm test            # vitest: unit tests + fake hub on port 8803 (pairing, request/response, run policy, open_url, reconnect)
npm run typecheck   # tsc --noEmit
```

Layout: `src/index.ts` CLI · `src/client.ts` WebSocket client · `src/pair.ts` · `src/config.ts` ·
`src/service.ts` · `src/actions/*` (one file per action; all OS access goes through the injectable `Sys`
in `actions/sys.ts`, so tests fake the OS) · `src/exec.ts` (the only place processes are started).
