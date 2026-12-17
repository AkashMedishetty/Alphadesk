.pragma library
// Labels, icons and tones per kind/state (mirrors client/src/lib/labels.ts).

var APPROVAL_ICON = { send_whatsapp: "whatsapp", send_email: "mail", create_calendar_event: "events", run_on_device: "terminal", agent_session: "sessions", "delete": "trash", other: "approvals" };
var APPROVAL_VERB = { send_whatsapp: "Send WhatsApp", send_email: "Send email", create_calendar_event: "Add to calendar", run_on_device: "Run command", agent_session: "Start session", "delete": "Delete", other: "Approve" };
var APPROVAL_STATE_TONE = { pending: "warn", approved: "accent", executed: "success", rejected: "", failed: "urgent", expired: "" };
var DESTRUCTIVE = { "delete": true, run_on_device: true };

var CHANNEL_ICON = { whatsapp: "whatsapp", email: "mail", slack: "slack", sms: "sms", internal: "spark" };
var CHANNEL_LABEL = { whatsapp: "WhatsApp", email: "Email", slack: "Slack", sms: "SMS", internal: "Orbit" };
var TRIAGE_TONE = { urgent: "urgent", "needs-reply": "warn", fyi: "" };
var TRIAGE_LABEL = { urgent: "Urgent", "needs-reply": "Needs reply", fyi: "FYI" };

var SESSION_TONE = { starting: "accent", running: "accent", waiting: "warn", idle: "", done: "success", error: "urgent", stopped: "" };
var COMMAND_LABEL = { queued: "Queued", thinking: "Thinking", acting: "Working", waiting_approval: "Needs approval", done: "Done", error: "Error" };
var COMMAND_TONE = { queued: "accent", thinking: "accent", acting: "accent", waiting_approval: "warn", done: "success", error: "urgent" };
var STATUS_TONE = { live: "success", wrap: "success", confirmed: "accent", planning: "", lead: "warn", done: "", cancelled: "urgent" };

function isRunning(c) { return !!c && (c.state === "queued" || c.state === "thinking" || c.state === "acting"); }
