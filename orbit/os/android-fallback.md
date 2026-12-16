# Orbit on the stock Android tablet (no unlocking, works today)

Before replacing Android on the Lenovo Tab 4 8 Plus, try this. It keeps everything that only stock
Android can do — **Widevine L1, so Netflix/Prime in HD**, the Play Store, banking apps — and still turns the
tablet into a fast Orbit screen. Most of the "laggy" feeling on old Android comes from vendor bloat,
background apps and animations, not from the hardware itself.

Everything here is reversible.

## 1. Install Orbit as an app (PWA)

1. Open **Chrome**, go to your hub URL (e.g. `https://orbit.example.com`), pair with the 6-digit code.
2. Chrome menu (⋮) → **Install app** (or **Add to Home screen** → *Install*). Chrome builds a WebAPK: Orbit
   then opens full-screen from its own icon, has its own entry in the app switcher and receives push
   notifications (approvals, reminders, urgent WhatsApp) even when closed.
3. Settings → Apps → Chrome → Battery → *Not optimized* (otherwise Android may delay notifications).

Chrome version note: Google ends Chrome updates for old Android releases from time to time; if the Play
Store no longer updates Chrome on Android 8.1, the installed version keeps working (the Orbit client is
deliberately small and does not need cutting-edge browser features). Firefox for Android is an alternative
(*Add to Home screen* there too) — check which one the Play Store still updates on your tablet.

## 2. Make it a kiosk (optional)

| Option | Cost | What it does |
|---|---|---|
| **Screen pinning** (built in) | free | Settings → Security → *Screen pinning* on. Open Orbit → Overview → pin. Back+Overview to unpin (optionally PIN-protected). Good enough for an office wall screen. |
| **Fully Kiosk Browser** | paid "PLUS" license per device for kiosk features | Full-screen browser that starts on boot, locks out the rest of Android, auto-reloads, motion-wake, remote admin, keeps the screen on while charging. Point its Start URL at your hub. |
| F-Droid kiosk launchers | free | Several open-source "single app" launchers exist on F-Droid (search *kiosk*); quality varies — test before an event. |

For the **badge-printing kiosk** (Pantum BP2310) the badge kiosk PWA uses the same approach; see
`orbit/badges` for its print paths (station, or Android print dialog).

## 3. Speed it up

### Animations at 0.5× (biggest perceived win)

Settings → About tablet → tap *Build number* 7× → Developer options → *Window animation scale*,
*Transition animation scale*, *Animator duration scale* → **0.5×**. Or over adb:

```bash
adb shell settings put global window_animation_scale 0.5
adb shell settings put global transition_animation_scale 0.5
adb shell settings put global animator_duration_scale 0.5
```

Also: static wallpaper (no live wallpaper), remove home-screen widgets you don't use, turn off Lenovo
"Productivity mode" extras you don't need, and disable auto-sync for accounts you don't use.
Do **not** set "Background process limit" or "Don't keep activities" — they break notifications.

### Debloat with adb (no root)

`pm uninstall --user 0` removes an app **for the current user only**. The APK stays on the read-only
system partition, so nothing is permanently lost and a factory reset brings everything back. Each app can
also be restored individually:

```bash
adb shell cmd package install-existing <package>
```

Setup: install Android platform-tools on your computer, enable *USB debugging* in Developer options,
connect, accept the prompt on the tablet, then:

```bash
adb devices
adb shell pm list packages | sort > packages-before.txt     # keep this list
adb shell pm list packages | grep -iE 'lenovo|microsoft|skype|facebook|netflix|google' # what's there
```

**Only remove packages that actually appear in *your* list.** Names differ between firmware versions
(TB-8704F vs TB-8704X, Android 7.1 vs 8.1). Candidates that are generally safe to remove on Lenovo tablets
— check each one, one at a time, and reboot + test after a batch:

| Package | What | Notes |
|---|---|---|
| `com.lenovo.leos.appstore` | Lenovo app store | safe |
| `com.lenovo.ue.device` | Lenovo "User Experience" telemetry | safe |
| `com.lenovo.lsf.user` | Lenovo ID | remove only if you don't use Lenovo account features |
| `com.lenovo.kidsmode` / `com.lenovo.kidmode` | Kid's Mode (name varies) | safe if unused |
| `com.microsoft.office.word` / `.excel` / `.powerpoint` | Office preinstalls | safe (reinstall from Play if needed) |
| `com.microsoft.skydrive` | OneDrive | safe |
| `com.skype.raider` | Skype | safe |
| `com.facebook.katana`, `com.facebook.appmanager`, `com.facebook.services`, `com.facebook.system` | Facebook stubs (if present) | safe |
| `com.google.android.music` | Play Music (discontinued) | safe |
| `com.google.android.videos` | Play Movies / Google TV | safe |
| `com.google.android.apps.magazines` | Google News | safe |
| `com.google.android.apps.books` | Play Books | safe |
| `com.google.android.talk` | Hangouts (discontinued) | safe |
| `com.google.android.apps.docs` | Drive | safe if unused |

```bash
adb shell pm uninstall --user 0 com.lenovo.leos.appstore
# …one by one; to undo:
adb shell cmd package install-existing com.lenovo.leos.appstore
```

**Never remove**: anything starting with `com.android.` or `com.qualcomm.`, `com.google.android.gms`
(Play services), `com.google.android.gsf`, `com.android.vending` (Play Store), `com.google.android.webview`
/ `com.android.webview`, the launcher you use, keyboard (`com.google.android.inputmethod.latin` or
Lenovo's), anything with `provider`, `systemui`, `settings`, `phone`, `telephony`, `bluetooth`, `nfc`,
`media`, `drm`, `keychain`, `packageinstaller` in the name. Removing Play services breaks push
notifications (Orbit approvals!) and DRM.

If something breaks: `install-existing` it back, or Settings → System → Reset → factory reset.

## 4. LineageOS (custom Android) — middle ground

Community (unofficial) LineageOS builds have existed for the TB-8704F/X — look for the Tab 4 8 Plus
forum on XDA Developers. A newer, de-bloated Android can feel noticeably faster and gets newer security
patches, and keeps Android apps without Waydroid. Trade-offs:

- Requires **bootloader unlock → wipes data**, and usually **drops Widevine to L3** (Netflix in SD,
  some apps refuse to run) — permanently on many devices, even after returning to stock.
- Unofficial builds depend on one maintainer: check how recently it was updated, and only flash builds
  you trust. Google apps (GApps) must be flashed separately; Play Integrity may fail → some banking and
  streaming apps won't install or run.

Order of preference for this tablet: **stock + this guide** (keeps HD streaming) → **LineageOS** (newer
Android, loses L1) → **Orbit OS** (lightest, Orbit-only + Waydroid, loses L1, depends on the postmarketOS
port status — see [README.md](README.md)).
