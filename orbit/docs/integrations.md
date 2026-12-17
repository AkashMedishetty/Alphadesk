# Orbit integrations: WhatsApp, Gmail, Google Calendar and IMAP/SMTP mail

The hub (`hub/src/integrations/`) connects Orbit to WhatsApp Business, Gmail and Google Calendar.
Each one turns on only when its environment variables are set. Until then the AI sees it as
`enabled:false`, the UI shows a **Connect** hint, and approved sends are recorded in the inbox as
"(not sent — integration not configured)".

The rule never changes: **the agent prepares, a human sends.** Inbound messages are stored and
triaged automatically. Every outbound WhatsApp message, email and calendar write is an Approval,
and it runs only after you tap **Approve**.

| Integration | Env vars | What Orbit does with it |
|---|---|---|
| WhatsApp Business Cloud API | `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_APP_SECRET` | Receives vendor and client messages through a webhook, links them to vendors and events, drafts replies for approval, sends approved text and template messages, and tracks delivery and read ticks |
| Gmail | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REFRESH_TOKEN` | Checks INBOX every 2 minutes, links mail to vendors and events, drafts replies, sends approved emails, and lets the AI search mail |
| Google Calendar | same as Gmail, plus optional `GOOGLE_CALENDAR_ID` (default `primary`) | Lets the AI read your schedule and create events after you approve them |

You also need `ORBIT_PUBLIC_URL`: the public HTTPS address of your hub, for example
`https://orbit.example.com`. Meta has to be able to reach it.

---

## 1. WhatsApp Business Platform (Cloud API)

### Why not just automate my personal WhatsApp?

Unofficial tools that drive a personal or WhatsApp Business **app** account (whatsapp-web.js,
Baileys, browser automation) break WhatsApp's Terms of Service. WhatsApp detects automated
behaviour and **permanently bans the number**. For an agency whose vendors all know that number,
a ban is a disaster. Orbit therefore automates only the official **Cloud API**, and for your
personal chats it recommends the approach below.

> **Recommended: keep personal WhatsApp in a panel.** Open `https://web.whatsapp.com` in an Orbit
> web panel (or a browser tab on the tablet) and link it with *Linked devices* on your phone. You
> read and reply yourself and nothing is automated, so nothing is at risk. Use a separate number on
> the Cloud API for the vendor and client line that Orbit triages and drafts for.

### Step by step

1. **Create a Meta app.** Go to <https://developers.facebook.com/apps> → *Create app* → use case
   *Other* → type **Business** → attach your Meta Business portfolio (create one at
   <https://business.facebook.com> if you don't have one).
2. **Add the WhatsApp product.** In the app dashboard click *Add product* → **WhatsApp** → *Set up*.
   Meta creates a WhatsApp Business Account (WABA) and a free test number.
3. **Add your real number.** Go to *WhatsApp → API Setup → Add phone number*. The number must
   **not** be registered on the WhatsApp or WhatsApp Business app (delete it there first, or use a
   new SIM). Verify it by SMS or voice call and set the display name. Meta reviews the display name.
4. **Copy the Phone number ID.** It is on *API Setup*, under the number: a long numeric id, **not**
   the phone number. → `WHATSAPP_PHONE_NUMBER_ID`.
5. **Create a permanent token.** The token on *API Setup* expires after 24 h, so do not use it.
   1. In <https://business.facebook.com/settings> → *Users → System users* → **Add** → role *Admin*.
   2. *Assign assets*: select your app (full control) and your WhatsApp account (full control).
   3. *Generate new token*: pick your app, set expiry to **Never**, and tick the permissions
      `whatsapp_business_messaging` and `whatsapp_business_management`.
   4. Copy it → `WHATSAPP_TOKEN`. Treat it like a password.
6. **Pick a verify token.** Any random string you invent, for example from `openssl rand -hex 16`.
   → `WHATSAPP_VERIFY_TOKEN`.
7. **Copy the app secret.** *App settings → Basic → App secret → Show*. → `WHATSAPP_APP_SECRET`.
   With it set, Orbit checks the `X-Hub-Signature-256` HMAC on every webhook call against the exact
   raw request bytes and rejects forged calls with `401`. Without it, anyone who knows your URL
   could inject fake messages. Always set it in production.
8. **Start the hub** with the four variables and `ORBIT_PUBLIC_URL`, so it can answer Meta's check.
9. **Configure the webhook.** Go to *WhatsApp → Configuration → Webhook → Edit*:
   - Callback URL: **`$ORBIT_PUBLIC_URL/webhooks/whatsapp`**, for example
     `https://orbit.example.com/webhooks/whatsapp`
   - Verify token: the value of `WHATSAPP_VERIFY_TOKEN`
   - Click *Verify and save*. Meta calls
     `GET …/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=…&hub.challenge=…`, and Orbit
     echoes the challenge only when the token matches.
   - Under *Webhook fields*, **subscribe to `messages`**. This field carries inbound messages and
     the sent, delivered, read and failed status updates.
10. **Go live.** Switch the app to *Live* mode (*App settings → Basic*: add a privacy policy URL)
    and add a payment method to the WABA, which conversations outside the free tier need. Send a
    WhatsApp to your number. It should appear in Orbit's inbox within a second, linked to the
    vendor if their phone matches.

```env
WHATSAPP_TOKEN=EAAG…            # permanent system-user token
WHATSAPP_PHONE_NUMBER_ID=1234567890
WHATSAPP_VERIFY_TOKEN=your-random-string
WHATSAPP_APP_SECRET=abcdef…
ORBIT_PUBLIC_URL=https://orbit.example.com
```

The Graph API version is pinned in one place: `GRAPH_API_VERSION` in
`hub/src/integrations/whatsapp.ts` (currently `v21.0`).

### The 24-hour customer-service window and templates

WhatsApp allows **free-form text only within 24 hours of the contact's last message to you**.
Outside that window, for example a vendor you haven't heard from since last week, a text message
is rejected with error **131047 "Re-engagement message"**. Orbit shows that error, with an
explanation, as the result of the failed approval. Nothing is sent silently.

To start or restart a conversation, use an approved **message template**:

1. Go to *WhatsApp Manager → Message templates → Create template*. Category **Utility** suits
   vendor coordination; **Marketing** suits promotions. Write a body with placeholders, for example
   `Hi {{1}}, quick check on {{2}} — can you confirm timings? Reply here and we'll take it from there.`
2. Wait for approval, usually a few minutes.
3. Orbit sends it with
   `ctx.integrations.whatsapp.sendTemplate(to, 'vendor_followup', 'en', ['Rose', 'the Sharma Sangeet'])`.
   The params fill `{{1}}`, `{{2}}`… in order, and the language code must match the template's
   language exactly (`en`, `en_US`, `hi`…).

When the vendor replies, the 24-hour window opens and normal drafted replies work again. Orbit
records each contact's last inbound time in the hub kv store (`whatsapp:lastInbound:+<number>`).

### What Orbit does with inbound messages

- **Text** is stored as-is. **Image, video and document** messages are stored with their caption
  (`[image] Stage mockup`, `[document: quote.pdf] Our quote`). Voice notes, locations, contact
  cards, button replies and list replies get a short label. Reactions are ignored.
- `threadKey` is the sender's number in E.164 (`+919876543210`), so replies go to the right chat.
- **Vendor link:** the sender is matched against `vendor.phone` after normalising to E.164. Local
  forms such as `098765 43210` and `9876543210` also match.
- **Event link:** set when that vendor is on **exactly one** upcoming event (not done or cancelled,
  not ended more than 12 h ago). Otherwise the AI triage decides.
- Meta redelivers webhooks, so messages are deduplicated by their `wamid`.
- Each new message is then passed to AI triage. The triage labels it urgent, needs-reply or fyi,
  and drafts a reply as a pending approval.

**Delivery ticks:** each send's `wamid` is remembered. When Meta reports `sent`, `delivered`,
`read` or `failed`, Orbit updates the matching outbound inbox message (`delivery`,
`deliveryError`) and posts a warning notice if the send failed. Out-of-order updates never move a
message backwards.

### Troubleshooting

| Symptom | Fix |
|---|---|
| *Verify and save* fails | The hub is not reachable at `ORBIT_PUBLIC_URL` over HTTPS, or `WHATSAPP_VERIFY_TOKEN` differs. The hub log says "webhook verified" on success. |
| Webhook calls get `401` | `WHATSAPP_APP_SECRET` is wrong. It must be the secret of the app that owns the webhook. |
| Nothing arrives | The `messages` field isn't subscribed, or the app is still in Development mode and the sender isn't a test recipient. |
| `code 190` | The token expired or was revoked. Create a permanent system-user token (step 5). |
| `code 131030` | You are on the test number and the recipient isn't in its allowed list. |
| `code 131047` | The 24-hour window has closed. Send a template. |

---

## 2. Google: Gmail and Calendar

Orbit uses one OAuth **refresh token** for your Google account. The hub exchanges it at
`https://oauth2.googleapis.com/token` for short-lived access tokens, caches each one until shortly
before it expires, and refreshes automatically, including after an unexpected 401.

Scopes requested:

- `https://www.googleapis.com/auth/gmail.modify`: read, search and send mail. It cannot
  permanently delete mail.
- `https://www.googleapis.com/auth/calendar.events`: read and create events.

### Step by step

1. **Create or choose a Google Cloud project** at <https://console.cloud.google.com>.
2. **Enable the APIs:** *APIs & Services → Library* → enable **Gmail API** and **Google Calendar API**.
3. **Set up the OAuth consent screen** (*Google Auth Platform → Branding / Audience*):
   - For a Google Workspace domain, choose user type **Internal**. Refresh tokens then don't expire.
   - For a personal Gmail account, choose **External**, add yourself under *Test users*, and then
     **publish the app** (*Audience → Publish app*). An app left in *Testing* issues refresh
     tokens that **expire after 7 days**. An unverified published app shows a warning screen once;
     click *Advanced → Continue*. That's fine for your own account.
   - Under *Data access*, add the two scopes above.
4. **Create an OAuth client:** *Clients → Create client* → application type **Desktop app**. Copy
   the client ID and secret → `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`.
5. **Get a refresh token** with the bundled one-off script, run on a machine with a browser:

   ```bash
   cd hub
   GOOGLE_CLIENT_ID=… GOOGLE_CLIENT_SECRET=… npx tsx src/integrations/google-auth-cli.ts
   ```

   The script starts a temporary server on `http://127.0.0.1:53682/callback` (change it with
   `--port`) and prints a Google consent URL. Open the URL, pick the account and allow access.
   The script then exchanges the code (with PKCE) and prints `GOOGLE_REFRESH_TOKEN=…`. Desktop-app
   clients accept loopback redirects without registering them.

   If you run the script on a remote server, forward the port first:
   `ssh -L 53682:127.0.0.1:53682 yourserver`.
6. **Configure the hub** and restart it:

   ```env
   GOOGLE_CLIENT_ID=1234-abc.apps.googleusercontent.com
   GOOGLE_CLIENT_SECRET=GOCSPX-…
   GOOGLE_REFRESH_TOKEN=1//0…
   GOOGLE_CALENDAR_ID=primary        # or a shared calendar id like team@group.calendar.google.com
   ```

### What Orbit does

- **Inbox poller** (every 2 minutes, starting a few seconds after boot):
  - The first run records the mailbox `historyId` and imports only the **last day** of INBOX mail,
    at most 20 messages, so a backlog doesn't flood the inbox.
  - After that, it asks `users.history.list` for messages added to INBOX since the stored
    `historyId`.
  - If that cursor has expired (Gmail keeps history for about a week), it resyncs by date from the
    last message it saw.
  - The cursor lives in the hub kv store under `google:gmail:cursor`.
  - Each message becomes an `InboxMessage` with channel `email`, `threadKey` set to the Gmail
    thread id, and the plain-text body (falling back to the HTML with tags stripped). It is linked
    to a vendor by `vendor.email`, and to an event the same way WhatsApp messages are. Drafts,
    sent mail and spam are skipped, and messages are deduplicated by Gmail id.
- **Send** (approval executor only): builds an RFC 2822 UTF-8 message, base64url-encodes it, and
  sends it with `users.messages.send` from your account. The subject is RFC 2047-encoded so
  non-ASCII text arrives intact, and line breaks are stripped from headers to block header
  injection.
- **Search** (AI tool): `users.messages.list?q=` (normal Gmail search syntax), then fetches
  From/Subject/Date and the snippet for each result.
- **Calendar:** `list` uses `events.list` with `singleEvents=true&orderBy=startTime`, so recurring
  events are expanded and cancelled ones are dropped. `create`, which runs only after approval,
  writes timed events with the hub `TZ`. It also writes all-day events when given `YYYY-MM-DD`
  dates; Google treats the end date as exclusive, so Orbit fixes it up.

### Troubleshooting

| Symptom | Fix |
|---|---|
| `invalid_grant` | The refresh token expired or was revoked: a *Testing*-mode app, a password change, or removed access. Publish the app if needed, re-run the CLI and update `GOOGLE_REFRESH_TOKEN`. |
| `403 … insufficient scopes` | The token is missing a scope. Re-run the CLI; it warns when a scope wasn't granted. |
| No `refresh_token` printed | Google issues one only on first consent. Revoke Orbit at <https://myaccount.google.com/permissions> and run the CLI again. The CLI already forces `prompt=consent`. |

---

## 3. Mail over IMAP and SMTP (any provider)

Works with Google Workspace / Gmail, Microsoft 365 / Outlook, Zoho, cPanel hosting and any other
host that offers IMAP and SMTP. When an IMAP account is set up it is the hub's email integration
(the Gmail API poller above stands down so nothing is ingested twice).

### Set it up on the tablet (owner)

Mail app → **Set up mail** → pick Google Workspace or Gmail, Microsoft 365, Zoho or Other → enter
the address and an **app password** → **Connect**. The hub signs in to both IMAP and SMTP before
saving; the account is stored in `ORBIT_DATA_DIR/mail-account.json` (file mode 0600) and the password
is never sent back to any device or written to the log. Remove it from the same screen.

- **Gmail / Google Workspace:** turn on 2-Step Verification, then create an app password at
  <https://myaccount.google.com/apppasswords>. IMAP is on by default for Workspace (an admin can turn it off).
- **Microsoft 365:** the tenant admin must allow IMAP and *Authenticated SMTP* for the mailbox. Many
  tenants have basic authentication off; then an app password (with 2-step verification) is needed.
- **Zoho:** enable IMAP access in Zoho Mail settings; with two-factor sign-in use an app-specific
  password. India-hosted accounts use `imap.zoho.in` / `smtp.zoho.in`.
- **cPanel and other hosts:** usually `mail.yourdomain.com`, ports 993 (IMAP, TLS) and 465 (SMTP, TLS).

### Or from env

`ORBIT_MAIL_IMAP_HOST`, `ORBIT_MAIL_IMAP_PORT` (993), `ORBIT_MAIL_IMAP_TLS` (1), `ORBIT_MAIL_IMAP_USER`,
`ORBIT_MAIL_IMAP_PASS`, `ORBIT_MAIL_SMTP_HOST` (IMAP host with `imap.`→`smtp.`), `ORBIT_MAIL_SMTP_PORT`
(465; other ports use STARTTLS), `ORBIT_MAIL_SMTP_USER` / `ORBIT_MAIL_SMTP_PASS` (default to the IMAP
ones), `ORBIT_MAIL_FROM` (`Name <address>`). An account set on the tablet wins over env.

### What Orbit does

- Syncs **INBOX** and **Sent** (last 14 days, up to 60 messages on first run; then everything new)
  into the inbox as `channel: 'email'`, deduplicated by Message-ID, threaded by References /
  In-Reply-To (and "Re:" mail without them by subject + participants). IMAP IDLE pushes new mail
  within seconds; a 3-minute poll is the backstop.
- New unread mail goes through AI triage; drafted replies become pending approvals, as for WhatsApp.
- Marking a message read or unread in Orbit sets `\Seen` on the server, and the other way round.
- Bodies are fetched when you open a message. HTML is rebuilt into plain formatting (bold, lists,
  links) — scripts, styles, images and tracking pixels never load. Attachments download on demand.
- **Sending always goes through an approval.** Compose / reply / forward creates a `send_email`
  approval with the exact text; after approval the hub sends via SMTP with proper threading headers
  and, for hosts other than Google, Microsoft and Zoho (which file SMTP sends themselves), files a
  copy in Sent unless one is already there.

## Reliability and security notes (all integrations)

- **Timeouts:** every request is aborted after 15 s (`AbortSignal.timeout`).
- **Retries:** requests are retried up to **3 times** with exponential backoff and jitter on
  `429` and `5xx`, honouring `Retry-After`. Network errors are retried only for `GET` requests,
  because a timed-out send may already have been delivered, and retrying could send it twice.
- **Secrets:**
  - Tokens, the app secret and refresh tokens are read only from env.
  - They are never logged: the integrations' logger and error messages redact configured secret
    values and anything shaped like a token (`Bearer …`, `ya29.…`, `1//…`, `EAA…`).
  - They are never sent to clients.
- **Webhook auth:** `/webhooks/whatsapp` is the one non-`/api` write endpoint without device auth.
  It is protected by the HMAC signature, so set `WHATSAPP_APP_SECRET`.
- **Wiring:** integrations are created before the AI orchestrator. Boot must connect inbound
  triage after creating it:

  ```ts
  const integ = createIntegrations(ctx);
  ctx.integrations = integ.registry;
  const ai = createOrchestrator(ctx);
  integ.onInbound?.((id) => void ai.triage(id).catch((err) => log.warn('triage failed', err)));
  ```

  Until this is wired, inbound messages are still stored, and the hub logs one warning.
