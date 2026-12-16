import type { Approval, AgentSession, Command, InboxMessage } from '../../../shared/protocol.ts';
import type { IconName } from './icons.ts';

export const APPROVAL_ICON: Record<Approval['kind'], IconName> = {
  send_whatsapp: 'whatsapp',
  send_email: 'mail',
  create_calendar_event: 'events',
  run_on_device: 'terminal',
  agent_session: 'sessions',
  delete: 'trash',
  other: 'approvals',
};

export const APPROVAL_VERB: Record<Approval['kind'], string> = {
  send_whatsapp: 'Send WhatsApp',
  send_email: 'Send email',
  create_calendar_event: 'Add to calendar',
  run_on_device: 'Run command',
  agent_session: 'Start session',
  delete: 'Delete',
  other: 'Approve',
};

export const APPROVAL_STATE_TONE: Record<Approval['state'], string> = {
  pending: 'warn',
  approved: 'accent',
  executed: 'success',
  rejected: '',
  failed: 'urgent',
  expired: '',
};

export const CHANNEL_ICON: Record<InboxMessage['channel'], IconName> = {
  whatsapp: 'whatsapp',
  email: 'mail',
  slack: 'slack',
  sms: 'sms',
  internal: 'spark',
};

export const CHANNEL_LABEL: Record<InboxMessage['channel'], string> = {
  whatsapp: 'WhatsApp',
  email: 'Email',
  slack: 'Slack',
  sms: 'SMS',
  internal: 'Orbit',
};

export const TRIAGE_TONE: Record<NonNullable<InboxMessage['triage']>, string> = {
  urgent: 'urgent',
  'needs-reply': 'warn',
  fyi: '',
};

export const TRIAGE_LABEL: Record<NonNullable<InboxMessage['triage']>, string> = {
  urgent: 'Urgent',
  'needs-reply': 'Needs reply',
  fyi: 'FYI',
};

export const SESSION_TONE: Record<AgentSession['state'], string> = {
  starting: 'accent',
  running: 'accent',
  waiting: 'warn',
  idle: '',
  done: 'success',
  error: 'urgent',
  stopped: '',
};

export const COMMAND_LABEL: Record<Command['state'], string> = {
  queued: 'Queued',
  thinking: 'Thinking',
  acting: 'Working',
  waiting_approval: 'Needs approval',
  done: 'Done',
  error: 'Error',
};

export const COMMAND_TONE: Record<Command['state'], string> = {
  queued: 'accent',
  thinking: 'accent',
  acting: 'accent',
  waiting_approval: 'warn',
  done: 'success',
  error: 'urgent',
};

export const isRunning = (c: Command) => c.state === 'queued' || c.state === 'thinking' || c.state === 'acting';
