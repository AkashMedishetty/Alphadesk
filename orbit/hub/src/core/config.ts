import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import type { Config, Logger } from '../context.ts';

function num(v: string | undefined): number | undefined {
  if (v === undefined || v.trim() === '') return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}

function str(v: string | undefined): string | undefined {
  const s = v?.trim();
  return s ? s : undefined;
}

function validTz(tz: string | undefined): string | undefined {
  if (!tz) return undefined;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return tz;
  } catch {
    return undefined;
  }
}

function bool(v: string | undefined): boolean | undefined {
  const s = v?.trim().toLowerCase();
  if (!s) return undefined;
  if (['1', 'true', 'yes', 'on', 'tls', 'ssl'].includes(s)) return true;
  if (['0', 'false', 'no', 'off', 'starttls'].includes(s)) return false;
  return undefined;
}

/**
 * IMAP/SMTP account from ORBIT_MAIL_*: IMAP host + user + pass are required; SMTP host defaults to the
 * IMAP host with "imap" → "smtp", SMTP user/pass default to the IMAP ones, From defaults to the user.
 * TLS: IMAP defaults to implicit TLS (993); SMTP uses implicit TLS on 465, STARTTLS otherwise.
 */
export function mailFromEnv(env: NodeJS.ProcessEnv): Config['mail'] {
  const imapHost = str(env.ORBIT_MAIL_IMAP_HOST);
  const imapUser = str(env.ORBIT_MAIL_IMAP_USER);
  const imapPass = env.ORBIT_MAIL_IMAP_PASS; // passwords may contain spaces (Google app passwords): no trim
  if (!imapHost || !imapUser || !imapPass) return undefined;
  const imapSecure = bool(env.ORBIT_MAIL_IMAP_TLS) ?? true;
  const imapPort = num(env.ORBIT_MAIL_IMAP_PORT) ?? (imapSecure ? 993 : 143);
  const smtpPort = num(env.ORBIT_MAIL_SMTP_PORT) ?? 465;
  return {
    from: str(env.ORBIT_MAIL_FROM) ?? imapUser,
    imap: { host: imapHost, port: imapPort, secure: imapSecure, user: imapUser, pass: imapPass },
    smtp: {
      host: str(env.ORBIT_MAIL_SMTP_HOST) ?? imapHost.replace(/^imap\./i, 'smtp.'),
      port: smtpPort,
      secure: bool(env.ORBIT_MAIL_SMTP_TLS) ?? smtpPort === 465,
      user: str(env.ORBIT_MAIL_SMTP_USER) ?? imapUser,
      pass: env.ORBIT_MAIL_SMTP_PASS || imapPass,
    },
  };
}

export interface LoadedConfig {
  config: Config;
  /** True when setupSecret was generated (not provided via env). */
  generatedSecret: boolean;
}

/**
 * Builds Config from env. When ORBIT_SETUP_SECRET is unset:
 * - dev: a random secret is generated and printed once so the first device can bootstrap;
 * - production: a random secret is generated and NOT printed (bootstrap effectively disabled until set).
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env, log?: Logger): LoadedConfig {
  const port = num(env.PORT) ?? 8787;
  const dataDir = resolve(str(env.ORBIT_DATA_DIR) ?? './data');
  const publicUrl = (str(env.ORBIT_PUBLIC_URL) ?? `http://localhost:${port}`).replace(/\/+$/, '');
  const timezone = validTz(str(env.TZ)) ?? 'Asia/Kolkata';

  let setupSecret = str(env.ORBIT_SETUP_SECRET);
  let generatedSecret = false;
  if (!setupSecret) {
    generatedSecret = true;
    setupSecret = randomBytes(9).toString('base64url');
    if (env.NODE_ENV !== 'production') {
      const line = `[orbit] dev setup secret (set ORBIT_SETUP_SECRET to fix it): ${setupSecret}`;
      if (log) log.info(line);
      else console.log(line);
    } else {
      log?.warn('ORBIT_SETUP_SECRET is not set; first-run bootstrap is disabled until it is.');
    }
  }

  const whatsapp =
    str(env.WHATSAPP_TOKEN) && str(env.WHATSAPP_PHONE_NUMBER_ID)
      ? {
          token: str(env.WHATSAPP_TOKEN)!,
          phoneNumberId: str(env.WHATSAPP_PHONE_NUMBER_ID)!,
          verifyToken: str(env.WHATSAPP_VERIFY_TOKEN) ?? '',
          appSecret: str(env.WHATSAPP_APP_SECRET),
          allowUnsigned: env.WHATSAPP_ALLOW_UNSIGNED === '1',
        }
      : undefined;

  const google =
    str(env.GOOGLE_CLIENT_ID) && str(env.GOOGLE_CLIENT_SECRET) && str(env.GOOGLE_REFRESH_TOKEN)
      ? {
          clientId: str(env.GOOGLE_CLIENT_ID)!,
          clientSecret: str(env.GOOGLE_CLIENT_SECRET)!,
          refreshToken: str(env.GOOGLE_REFRESH_TOKEN)!,
          calendarId: str(env.GOOGLE_CALENDAR_ID),
        }
      : undefined;

  const mail = mailFromEnv(env);

  const config: Config = {
    port,
    dataDir,
    publicUrl,
    timezone,
    anthropicApiKey: str(env.ANTHROPIC_API_KEY),
    model: str(env.ORBIT_MODEL) ?? 'claude-opus-5-5',
    managedAgentId: str(env.ORBIT_MANAGED_AGENT_ID),
    managedEnvironmentId: str(env.ORBIT_MANAGED_ENV_ID),
    whatsapp,
    google,
    mail,
    setupSecret,
    monthlyBudgetUsd: num(env.ORBIT_MONTHLY_BUDGET_USD),
  };
  return { config, generatedSecret };
}
