/**
 * HubContext — the seam between hub core and the plug-in modules (ai/, integrations/).
 * Hub core implements it (hub/src/core/*). ai/ and integrations/ only depend on this interface,
 * so the three can be built in parallel. Do not import hub core internals from ai/ or integrations/.
 */
import type {
  Approval,
  ApprovalKind,
  CollectionName,
  Collections,
  Command,
  CommandStep,
  HelperAction,
  ID,
  InboxMessage,
  Notice,
  SessionLogLine,
} from '../../shared/protocol.ts';

export interface Config {
  port: number;
  dataDir: string; // sqlite file + vapid keys live here
  publicUrl: string; // e.g. https://orbit.example.com  (used for webhooks, push links)
  timezone: string; // IANA, default from TZ env or 'Asia/Kolkata'
  anthropicApiKey?: string; // absent → mock AI mode
  model: string; // default 'claude-opus-5-5'
  /** Managed Agents: pre-created agent + environment ids (see hub/README). Absent → sessions run in mock mode. */
  managedAgentId?: string;
  managedEnvironmentId?: string;
  /** `allowUnsigned` (WHATSAPP_ALLOW_UNSIGNED=1, dev only) accepts webhook POSTs without WHATSAPP_APP_SECRET. */
  whatsapp?: { token: string; phoneNumberId: string; verifyToken: string; appSecret?: string; allowUnsigned?: boolean };
  google?: { clientId: string; clientSecret: string; refreshToken: string; calendarId?: string };
  /** IMAP/SMTP mail account from env (ORBIT_MAIL_*). An account set on a device (PUT /api/mail/account) wins. */
  mail?: MailServerConfig;
  setupSecret: string; // required for /api/bootstrap
  monthlyBudgetUsd?: number; // soft cap; AI refuses new work beyond it
}

export interface MailServerConfig {
  /** "Name <address>" or a bare address. */
  from: string;
  imap: { host: string; port: number; secure: boolean; user: string; pass: string };
  smtp: { host: string; port: number; secure: boolean; user: string; pass: string };
}

/** Typed CRUD over the synced collections. Every write broadcasts an upsert/remove to clients. */
export interface Store {
  list<C extends CollectionName>(c: C, filter?: Partial<Collections[C]>): Collections[C][];
  get<C extends CollectionName>(c: C, id: ID): Collections[C] | undefined;
  /** Insert or replace. Missing id → generated. Missing timestamps → filled. Returns stored item. */
  put<C extends CollectionName>(c: C, item: Omit<Collections[C], 'id'> & { id?: ID }): Collections[C];
  patch<C extends CollectionName>(c: C, id: ID, patch: Partial<Collections[C]>): Collections[C] | undefined;
  remove(c: CollectionName, id: ID): boolean;
  /** Free-form key/value for module state (tokens, cursors). Not synced to clients. */
  kv: { get<T>(key: string): T | undefined; set<T>(key: string, value: T): void };
}

export interface Bus {
  /** Append-only streaming of a command's answer text to all clients (command.delta) AND persist it. */
  commandDelta(commandId: ID, text: string): void;
  commandStep(commandId: ID, step: Omit<CommandStep, 'at'>): void;
  setCommandState(commandId: ID, state: Command['state'], patch?: Partial<Command>): void;
  /** Persists the line, sends session.log to subscribed clients, and appends it to the session's `recent` (last 6). */
  sessionLog(line: Omit<SessionLogLine, 'at'> & { at?: string }): void;
}

/** Executes an approved action. Registered by modules; hub core calls it after a human approves. */
export type ApprovalExecutor = (approval: Approval, editedText?: string) => Promise<string>;

export interface Approvals {
  /** Create a pending approval; pushes a notification. Never executes anything. */
  request(input: {
    kind: ApprovalKind;
    title: string;
    summary: string;
    payload: Record<string, unknown>;
    editableText?: string;
    commandId?: ID;
    eventId?: ID;
    requestedBy?: Approval['requestedBy'];
  }): Approval;
  /**
   * Hub core registers defaults (only if no module registered one first) for:
   * 'agent_session' payload {title, goal} → orchestrator.sessions.start (sets payload.sessionId),
   * 'run_on_device' payload {deviceId, args} → helpers.request(deviceId,'run',args),
   * 'delete' payload {collection, id} → store.remove. request() also appends the id to command.approvalIds.
   */
  registerExecutor(kind: ApprovalKind, exec: ApprovalExecutor): void;
}

export interface Notify {
  /** Creates a Notice, broadcasts it, and sends Web Push to subscribed devices. */
  notice(n: Omit<Notice, 'id' | 'createdAt' | 'read'>): Notice;
}

export interface Helpers {
  /** Send an action to a connected desktop helper; resolves with its response. Rejects if offline/timeout. */
  request(deviceId: ID, action: HelperAction, args: Record<string, unknown>, timeoutMs?: number): Promise<unknown>;
  onlineHelpers(): ID[];
}

export interface Logger {
  info(msg: string, extra?: unknown): void;
  warn(msg: string, extra?: unknown): void;
  error(msg: string, extra?: unknown): void;
}

export interface HubContext {
  config: Config;
  store: Store;
  bus: Bus;
  approvals: Approvals;
  notify: Notify;
  helpers: Helpers;
  log: Logger;
  now(): Date;
  /** Integrations register outbound capabilities here so the AI can call them as tools. */
  integrations: IntegrationRegistry;
}

/** Contract implemented by hub/src/integrations and consumed by hub/src/ai. */
export interface IntegrationRegistry {
  whatsapp?: {
    enabled: boolean;
    /** Sends immediately — ONLY called by the approval executor. */
    send(to: string, text: string): Promise<{ messageId: string }>;
    /**
     * Sends an approved message template (works outside the 24-hour customer-service window).
     * `params` fill the body placeholders {{1}}, {{2}}… in order. ONLY called by approval executors.
     */
    sendTemplate?(to: string, templateName: string, lang: string, params?: string[]): Promise<{ messageId: string }>;
  };
  email?: {
    enabled: boolean;
    send(to: string, subject: string, body: string): Promise<{ messageId: string }>;
    search(query: string, max?: number): Promise<Array<{ id: string; from: string; subject: string; snippet: string; date: string }>>;
    /**
     * Richer send (IMAP/SMTP): Cc, threading (`inReplyTo` = the inbox message id being answered) and
     * forwarding (`forwardOf` = a message ref whose attachments are carried over). Returns the Message-ID
     * (recorded as the outbound InboxMessage's externalId), its thread and the From used.
     * ONLY called by the approval executor.
     */
    sendMail?(m: { to: string; cc?: string; subject: string; body: string; inReplyTo?: string; forwardOf?: string }): Promise<{
      messageId: string;
      threadKey?: string;
      from?: string;
    }>;
    /** Mirrors Orbit's read state to the provider (\Seen). Core calls it after PATCH /api/inbox/:id {read}. */
    setRead?(message: InboxMessage, read: boolean): Promise<void>;
  };
  calendar?: {
    enabled: boolean;
    list(fromIso: string, toIso: string): Promise<Array<{ id: string; title: string; start: string; end: string; location?: string }>>;
    create(ev: { title: string; start: string; end: string; location?: string; description?: string }): Promise<{ id: string }>;
  };
}

/** Plug-in module entry points (implemented in ai/index.ts and integrations/index.ts). */
export interface Orchestrator {
  /** Start processing a command asynchronously. Must return immediately. */
  run(command: Command): void;
  cancel(commandId: ID): void;
  /** Long-running agent sessions (Managed Agents). */
  sessions: {
    start(input: { title: string; goal: string; commandId?: ID }): Promise<ID>; // returns AgentSession id
    send(sessionId: ID, text: string): Promise<void>;
    stop(sessionId: ID): Promise<void>;
  };
  /** AI triage + draft reply for an inbound message (creates an approval with the draft). */
  triage(messageId: ID): Promise<void>;
}

export type CreateOrchestrator = (ctx: HubContext) => Orchestrator;
export type CreateIntegrations = (ctx: HubContext) => {
  registry: IntegrationRegistry;
  /** Fastify plugin registering webhook routes (e.g. /webhooks/whatsapp). */
  routes: (app: import('fastify').FastifyInstance) => Promise<void>;
  start(): Promise<void>;
  stop(): Promise<void>;
  /**
   * Sets the hook called with the id of every new inbound InboxMessage (WhatsApp webhook, Gmail poller).
   * Integrations are created before the orchestrator, so boot must wire it afterwards:
   * `integ.onInbound?.((id) => void orchestrator.triage(id).catch(log))`.
   */
  onInbound?: (cb: (messageId: ID) => void) => void;
};
