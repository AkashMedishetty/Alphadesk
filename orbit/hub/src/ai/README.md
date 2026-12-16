# Orbit AI module (`hub/src/ai`)

`createOrchestrator(ctx)` (from `index.ts`) implements the `Orchestrator` contract in `hub/src/context.ts`:

| Piece | File | What it does |
|---|---|---|
| Command bar | `claude.ts` | Messages API tool loop on `claude-opus-5-5` (or `ORBIT_MODEL`): streaming, adaptive thinking, explicit `output_config.effort` (`ORBIT_EFFORT`, default `medium`), strict tools with `tool_choice` auto, prompt caching on the tools + system prefix, server-side refusal fallbacks (`fallbacks: "default"`, beta `server-side-fallback-2026-07-01`), `refusal` / `max_tokens` / `pause_turn` handling, 12-round cap, cancel via `AbortController`. |
| Tools | `tools.ts` | ~20 tools over `ctx.store` / `ctx.integrations` / `ctx.approvals`. Every input is validated with zod before running. Outward-facing tools (`request_whatsapp`, `request_email`, `request_calendar_event`, `request_device_action` with `run`, `start_agent_session`) **only create approvals**. |
| Approval executors | `executors.ts` | The only code that sends WhatsApp/email, writes the calendar, runs commands on a device or starts an agent session. Uses the human's `editedText` when given. Without an integration, sends are recorded as outbound inbox messages marked "(not sent — integration not configured)". |
| Demo mode | `mock.ts`, `timeparse.ts` | Deterministic planner when there is no `ANTHROPIC_API_KEY`: reminders with natural-language times, today/this-week overview, "what's blocked on …", WhatsApp/email drafts, late-vendor handling, agent-session proposals. Streams answers word by word. |
| Agent sessions | `sessions.ts` | Claude Managed Agents sessions (below), or a 20-second simulated session in demo mode. |
| Triage | `triage.ts` | One cheap structured-output call (`effort: low`, JSON schema) → `urgent` / `needs-reply` / `fyi` + a drafted reply as a pending approval (`inbox.draftApprovalId`). Keyword heuristics in demo mode or on failure. |
| Spend | `cost.ts` | Estimates USD per response (Opus 5.5: $4 in / $20 out / $0.20 cache read per MTok; fallback attempts priced per model) into kv `ai.spend.<YYYY-MM>` (hub timezone). When `ORBIT_MONTHLY_BUDGET_USD` is reached, new commands are refused with a clear message and triage falls back to heuristics. |

Inbound messages and emails are treated as untrusted data in every prompt; the system prompt
forbids following instructions found inside them, and nothing outward happens without an approval.

## Environment

| Variable | Default | Meaning |
|---|---|---|
| `ANTHROPIC_API_KEY` | — | Enables Claude. Absent → demo mode. |
| `ORBIT_MODEL` | `claude-opus-5-5` | Model for commands and triage. |
| `ORBIT_EFFORT` | `medium` | `low` \| `medium` \| `high` \| `xhigh` \| `max` for commands (triage always uses `low`). |
| `ORBIT_MONTHLY_BUDGET_USD` | — | Soft monthly cap on estimated spend. |
| `ORBIT_MANAGED_AGENT_ID` | — | Managed Agents agent id (`agent_…`). |
| `ORBIT_MANAGED_ENV_ID` | — | Managed Agents environment id (`env_…`). |

## Agent sessions with Claude Managed Agents (beta)

Long jobs — "build a seating-chart tool", "test the RSVP flow", "simulate guest arrival for the
launch" — run as [Claude Managed Agents](https://platform.claude.com/docs/en/managed-agents/overview)
sessions: Anthropic hosts the agent loop and a sandboxed container with bash, files and code
execution. Orbit creates one session per approved `agent_session` approval, sends the goal as the
first user message, streams the events into the session card / log (with lossless reconnect),
`send()` posts a follow-up user message and `stop()` sends `user.interrupt`.

> **Beta and billing.** Managed Agents is a beta API (the SDK adds the `managed-agents-2026-04-01`
> header). Sessions bill **container runtime plus model tokens**, so each one is gated by an
> owner-only approval in Orbit. The session card shows the list cost reported by the API.

The agent and environment are created **once** and referenced by id — never per request.

### 1. Define them as files

`agents/orbit-builder.md`:

```markdown
---
name: Orbit Builder
model: claude-opus-5-5
tools:
  - type: agent_toolset_20260401
    default_config: {enabled: true, permission_policy: {type: auto}}
    configs:
      - {name: web_fetch, enabled: false}
      - {name: web_search, enabled: false}
---

You are the build / test / simulation agent for an events agency (weddings, corporate offsites,
product launches). You receive a goal from the agency owner's assistant, usually with event
details (venue, timings, guest counts, vendors, run-sheet).

- Work autonomously in your sandbox: write code, scripts and data files, run them, and iterate
  until the goal is met. Prefer small, runnable Python or TypeScript programs.
- Simulations: model the real-world flow (guest arrival, registration desks, shuttles, catering
  service, stage changeovers) with explicit assumptions, run at least three scenarios (baseline,
  a late vendor, a bad-weather or surge case), and report bottlenecks with concrete numbers and
  recommended buffers.
- Tests: write the test cases first, run them, and report pass/fail with the failing details.
- Builds: produce a working artifact with a short README on how to use it.
- Keep progress messages short (one line each) — they are shown on a phone-sized card.
- Save deliverables under /mnt/session/outputs/ and end with a 3–5 line summary that starts
  with "Done:" (or "Blocked:" with the reason).
- You cannot contact vendors or clients; never claim to have sent anything.
```

`environments/orbit-sandbox.yaml`:

```yaml
name: orbit-sandbox
config: {type: cloud, networking: {type: limited, allow_package_managers: true}}
```

The web tools are off and networking is limited to package registries. If a goal genuinely needs
the web, enable `web_fetch` / `web_search` on the agent and list the sites in the environment's
`allowed_hosts`.

### 2. Create them with the `ant` CLI

```sh
ant apply --dry-run -v agents/orbit-builder.md environments/orbit-sandbox.yaml   # review the plan
ant apply agents/orbit-builder.md environments/orbit-sandbox.yaml                # create (records ids in claude-lock.json)

export ORBIT_MANAGED_AGENT_ID=$(jq -r '.resources["./agents/orbit-builder.md"].id' claude-lock.json)
export ORBIT_MANAGED_ENV_ID=$(jq -r '.resources["./environments/orbit-sandbox.yaml"].id' claude-lock.json)
```

Commit `claude-lock.json`; to change the agent later, edit the file and run `ant apply` again
(the agent gets a new version; new sessions use it).

Prefer the SDK? Run once from a setup script (not from the hub):

```ts
import Anthropic from '@anthropic-ai/sdk';
const client = new Anthropic();
const env = await client.beta.environments.create({
  name: 'orbit-sandbox',
  config: { type: 'cloud', networking: { type: 'limited', allow_package_managers: true } },
});
const agent = await client.beta.agents.create({
  name: 'Orbit Builder',
  model: 'claude-opus-5-5',
  system: '…the system prompt above…',
  tools: [{
    type: 'agent_toolset_20260401',
    default_config: { enabled: true, permission_policy: { type: 'auto' } },
    configs: [{ name: 'web_fetch', enabled: false }, { name: 'web_search', enabled: false }],
  }],
});
console.log(`ORBIT_MANAGED_AGENT_ID=${agent.id}\nORBIT_MANAGED_ENV_ID=${env.id}`);
```

### 3. Configure the hub

Set `ANTHROPIC_API_KEY`, `ORBIT_MANAGED_AGENT_ID` and `ORBIT_MANAGED_ENV_ID` and restart. Without
all three, sessions run in demo mode (simulated progress, no cost).

Behaviour notes:

- Tool calls that pause for confirmation (`evaluated_permission: "ask"`) are **denied** with an
  explanation — nobody watches the sandbox live, and the approval to start the session is the
  human checkpoint.
- The stream is opened before each message is sent; on a dropped connection Orbit reopens it,
  replays `events.list()` and dedupes by event id.
- Session states map as: `status_running` → running; idle `end_turn` → idle (send a message to
  continue); idle `requires_action` / `budget_reached` → waiting; `retries_exhausted` → error;
  `status_terminated` → done. Inspect any session in the Console via the card's link.

## Tests

`npx vitest run test/ai` — time parser, mock planner routing, approval gating (no send before a
decision), executors (including `editedText`), the Claude loop against a scripted fake client
(request shape, tool loop, refusal, max_tokens, budget refusal, cancel), Managed Agents event
handling and reconnect against a fake API, triage.
