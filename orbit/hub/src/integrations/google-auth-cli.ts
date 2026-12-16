/**
 * One-off helper to obtain a Google OAuth refresh token for Orbit (Gmail + Calendar).
 *
 *   cd hub
 *   GOOGLE_CLIENT_ID=… GOOGLE_CLIENT_SECRET=… npx tsx src/integrations/google-auth-cli.ts [--port 53682]
 *
 * Use an OAuth client of type "Desktop app" (loopback redirects to 127.0.0.1 are allowed without
 * registering them). The script starts a tiny server on 127.0.0.1, prints the consent URL, waits
 * for Google to redirect back, exchanges the code (with PKCE) and prints GOOGLE_REFRESH_TOKEN.
 * The refresh token is printed only to your terminal — put it in the hub's .env and clear your
 * scrollback if the machine is shared.
 */
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { GOOGLE_SCOPES, GOOGLE_TOKEN_URL } from './google.ts';

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function b64url(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function main(): Promise<void> {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) {
    console.error('Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET (from your Desktop-app OAuth client) and run again.');
    process.exit(1);
  }
  const port = Number(arg('port') ?? process.env.GOOGLE_AUTH_PORT ?? 53682);
  const redirectUri = `http://127.0.0.1:${port}/callback`;
  const state = b64url(randomBytes(16));
  const verifier = b64url(randomBytes(32));
  const challenge = b64url(createHash('sha256').update(verifier).digest());

  const url = new URL(AUTH_URL);
  url.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: GOOGLE_SCOPES.join(' '),
    access_type: 'offline', // ask for a refresh token
    prompt: 'consent', // always return a refresh token, even if consented before
    include_granted_scopes: 'true',
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
  }).toString();

  const code = await new Promise<string>((resolve, reject) => {
    const server = createServer((req, res) => {
      const u = new URL(req.url ?? '/', redirectUri);
      if (u.pathname !== '/callback') {
        res.writeHead(404).end();
        return;
      }
      const err = u.searchParams.get('error');
      const got = u.searchParams.get('code');
      const ok = !err && got && u.searchParams.get('state') === state;
      res.writeHead(ok ? 200 : 400, { 'content-type': 'text/html; charset=utf-8' });
      res.end(
        ok
          ? '<h2>Orbit: Google connected.</h2><p>You can close this tab and return to the terminal.</p>'
          : `<h2>Orbit: authorisation failed</h2><p>${err ? String(err).replace(/[<>&]/g, '') : 'state mismatch'}</p>`,
      );
      server.close();
      if (ok) resolve(got);
      else reject(new Error(err ?? 'state mismatch — try again'));
    });
    server.on('error', reject);
    server.listen(port, '127.0.0.1', () => {
      console.log('\nOpen this URL in a browser on THIS machine and approve access:\n');
      console.log(url.toString());
      console.log(`\nWaiting for Google to redirect to ${redirectUri} …`);
    });
  });

  const res = await fetch(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      code_verifier: verifier,
    }).toString(),
    signal: AbortSignal.timeout(20_000),
  });
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok || typeof body.refresh_token !== 'string') {
    console.error(
      `Token exchange failed (HTTP ${res.status}): ${String(body.error ?? '')} ${String(body.error_description ?? '')}`.trim(),
    );
    if (res.ok) console.error('No refresh_token returned — revoke Orbit at https://myaccount.google.com/permissions and run again.');
    process.exit(1);
  }
  const granted = String(body.scope ?? '').split(' ');
  const missing = GOOGLE_SCOPES.filter((s) => !granted.includes(s));
  if (missing.length) console.warn(`\nWarning: these scopes were NOT granted: ${missing.join(', ')}`);
  console.log('\nAdd this to the hub environment (.env) and restart the hub:\n');
  console.log(`GOOGLE_REFRESH_TOKEN=${body.refresh_token}\n`);
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
