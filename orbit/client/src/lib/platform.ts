import type { DeviceKind } from '../../../shared/protocol.ts';

export interface PlatformInfo {
  kind: DeviceKind;
  platform: string;
  suggestedName: string;
}

/** Best-effort device kind/platform from the user agent (used for pairing and bootstrap). */
export function detectPlatform(ua = navigator.userAgent, touchPoints = navigator.maxTouchPoints || 0): PlatformInfo {
  let hinted = false;
  try {
    // The Orbit OS kiosk opens the hub at ORBIT_URL?platform=orbit-os (see os/pmaports/orbit-kiosk).
    hinted = typeof location !== 'undefined' && new URLSearchParams(location.search).get('platform') === 'orbit-os';
  } catch {
    /* non-browser */
  }
  if (hinted || /OrbitOS/i.test(ua)) return { kind: 'tablet', platform: 'orbit-os', suggestedName: 'Orbit OS tablet' };
  if (/iPhone|iPod/.test(ua)) return { kind: 'phone', platform: 'ios', suggestedName: 'iPhone' };
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && touchPoints > 1)) return { kind: 'tablet', platform: 'ios', suggestedName: 'iPad' };
  if (/Android/.test(ua)) {
    const model = /Android [\d.]+; ([^;)]+?)(?: Build|\))/.exec(ua)?.[1]?.trim();
    const phone = /Mobile/.test(ua);
    return {
      kind: phone ? 'phone' : 'tablet',
      platform: 'android',
      suggestedName: model && !/^K$/.test(model) ? model : phone ? 'Android phone' : 'Android tablet',
    };
  }
  if (/Macintosh|Mac OS X/.test(ua)) return { kind: 'desktop', platform: 'macos', suggestedName: 'Mac' };
  if (/Windows/.test(ua)) return { kind: 'desktop', platform: 'windows', suggestedName: 'Windows PC' };
  if (/CrOS/.test(ua)) return { kind: 'desktop', platform: 'chromeos', suggestedName: 'Chromebook' };
  if (/Linux/.test(ua)) return { kind: 'desktop', platform: 'linux', suggestedName: 'Linux PC' };
  return { kind: 'browser', platform: 'web', suggestedName: 'Browser' };
}
