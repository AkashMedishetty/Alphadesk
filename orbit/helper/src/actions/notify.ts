import { ActionError, PS_FLAGS, str, type Sys } from './sys.ts';

/**
 * Shows a desktop notification. Title/body are passed as process arguments (macOS) or
 * environment variables (Windows) — never spliced into script source.
 */
export async function notify(sys: Sys, args: Record<string, unknown>): Promise<{ shown: true; via: string }> {
  const title = (str(args, 'title', 200) ?? 'Orbit').trim() || 'Orbit';
  const body = (str(args, 'body', 1000) ?? str(args, 'text', 1000) ?? '').trim();

  if (sys.platform === 'darwin') {
    // AppleScript reads argv; the strings are data, not code.
    const r = await sys.exec('osascript', [
      '-e', 'on run argv',
      '-e', 'display notification (item 2 of argv) with title (item 1 of argv) sound name "default"',
      '-e', 'end run',
      title,
      body || ' ',
    ]);
    if (r.code !== 0) throw new ActionError(`osascript failed: ${r.stderr.trim() || r.code}`);
    return { shown: true, via: 'osascript' };
  }

  if (sys.platform === 'win32') {
    // Native WinRT toast (no BurntToast module needed). Uses PowerShell's AppUserModelID so it works
    // without registering our own. Text arrives via env vars and is XML-escaped inside the script.
    const script = [
      "$ErrorActionPreference='Stop'",
      '[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null',
      '[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null',
      '$t=[Security.SecurityElement]::Escape($env:ORBIT_TITLE); $b=[Security.SecurityElement]::Escape($env:ORBIT_BODY)',
      '$x=New-Object Windows.Data.Xml.Dom.XmlDocument',
      '$x.LoadXml("<toast><visual><binding template=`"ToastGeneric`"><text>$t</text><text>$b</text></binding></visual></toast>")',
      "$app='{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe'",
      '[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($app).Show([Windows.UI.Notifications.ToastNotification]::new($x))',
    ].join('; ');
    const env = { ...sys.env, ORBIT_TITLE: title, ORBIT_BODY: body };
    const r = await sys.exec('powershell.exe', [...PS_FLAGS, script], { env });
    if (r.code === 0) return { shown: true, via: 'winrt-toast' };
    // Fallback: msg.exe pops a message box on the console session (Pro/Enterprise editions).
    const m = await sys.exec('msg.exe', ['*', '/TIME:30', body ? `${title}\n\n${body}` : title]).catch(() => undefined);
    if (m && m.code === 0) return { shown: true, via: 'msg' };
    throw new ActionError(`Could not show a notification: ${r.stderr.trim().split('\n')[0] || 'toast failed'}`);
  }

  // Linux / BSD: libnotify
  const bin = await sys.which('notify-send');
  if (!bin) throw new ActionError('notify-send not found — install libnotify-bin (Debian/Ubuntu) or libnotify');
  const r = await sys.exec(bin, ['--app-name=Orbit', '--', title, body]);
  if (r.code !== 0) throw new ActionError(`notify-send failed: ${r.stderr.trim() || r.code}`);
  return { shown: true, via: 'notify-send' };
}
