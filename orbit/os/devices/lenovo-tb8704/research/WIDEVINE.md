# Widevine (DRM video) on Orbit OS / aarch64 Alpine

Status: research, no tablet changes. Priority 5.

## TL;DR

* Desktop Linux on arm64 has no Google-distributed Widevine for Chromium/Firefox the way x86-64
  has. The working community route is **Asahi Linux's `widevine-installer`**: it downloads Google's
  **ChromeOS arm64** browser image, extracts `libwidevinecdm.so` (Widevine **4.10.2662.3** from LaCrOS
  120.0.6098.0), patches only the ELF layout (`widevine_fixup.py`) and installs it for Firefox and
  Chromium. Software CDM = **Widevine L3**.
* The CDM is a **glibc** library (installer requires glibc ≥ 2.36). Alpine's Firefox/Chromium are
  **musl** processes and cannot load it; `gcompat` does not make a glibc C++ library loadable in a musl
  browser. → run the browser from **Flatpak** (glibc runtime), with the CDM mounted in.
* What L3 gets you (typical, verify — services change this): **Netflix ≤ 720p** in Firefox/Chrome on
  Linux (often 540p; needs a ChromeOS user agent on ARM), **Prime Video SD (~480p)** on Linux browsers,
  **Disney+ ≤ 720p** in browsers. No 1080p/4K, no HDR: those need L1 (hardware-backed), impossible here.
* **Recommendation:** Flatpak Firefox (Flathub, aarch64) + Asahi-extracted CDM via `MOZ_GMP_PATH`, opened
  by Orbit as a separate "media" window. Expect 720p at best; the A53 cores decode 720p H.264/VP9 in
  software acceptably. Confidence: medium that Netflix plays (CDM revocation and UA checks are the
  risk), high that the CDM loads.

## 1. How the Asahi installer works (https://github.com/AsahiLinux/widevine-installer)

```
DISTFILES_BASE=https://commondatastorage.googleapis.com/chromeos-localmirror/distfiles
LACROS_NAME=chromeos-lacros-arm64-squash-zstd   LACROS_VERSION=120.0.6098.0   WIDEVINE_VERSION=4.10.2662.3
curl $DISTFILES_BASE/$LACROS_NAME-$LACROS_VERSION -o lacros.squashfs
unsquashfs lacros.squashfs 'WidevineCdm/*'
python3 widevine_fixup.py WidevineCdm/_platform_specific/cros_arm64/libwidevinecdm.so libwidevinecdm.so
install → /var/lib/widevine/{libwidevinecdm.so,manifest.json,LICENSE}
          /var/lib/widevine/gmp-widevinecdm/system-installed/   (Firefox GMP layout)
          /var/lib/widevine/WidevineCdm/_platform_specific/linux_arm64/  (Chromium layout;
          plus an empty linux_x64/libwidevinecdm.so because Chromium checks that path)
Firefox: MOZ_GMP_PATH=/var/lib/widevine/gmp-widevinecdm/system-installed + prefs
         media.gmp-widevinecdm.version="system-installed", .visible/.enabled=true, .autoupdate=false,
         media.eme.enabled=true
```

The fixup only rewrites program headers/alignment so the ChromeOS build loads with a normal glibc
dynamic loader (Asahi also needs it for 16 K pages; we have 4 K pages). The installer refuses to run
without glibc — on our side we run its steps by hand (the Python script is plain Python and works anywhere).

## 2. Options on Alpine (musl)

| Option | How | Pros | Cons |
|---|---|---|---|
| **Flatpak Firefox** (recommended) | `flatpak install flathub org.mozilla.firefox` (aarch64 build on Flathub) + CDM via `MOZ_GMP_PATH` | glibc runtime, Mozilla-maintained, sandboxed | ~1 GB disk for runtime; separate from Orbit's Chromium |
| Flatpak Chromium | `org.chromium.Chromium` + `WidevineCdm` dir in its config | Chromium UI like the rest of Orbit | Chromium's Widevine discovery on Linux arm64 is hackier (see `linux_x64` hack) |
| glibc chroot / distrobox | Debian arm64 rootfs + Debian Chromium/Firefox | full control | more RAM/disk, manual updates |
| Google Chrome for Linux arm64 | only if Google ships it (check google.com/chrome for an arm64 `.deb`): official Widevine via component updater | official | glibc `.deb` → still needs a chroot/distrobox on Alpine |
| Waydroid + Android apps | Netflix/Prime Android apps | native apps | Android L3 → Netflix SD only; Waydroid on 2.8 GB RAM is heavy |
| gcompat | — | — | does not work for a C++ glibc CDM inside a musl browser |

## 3. Concrete steps (Flatpak Firefox)

On the Mac (needs `squashfs` from Homebrew or Docker; the CDM is Google's, licence text in the image):

```sh
git clone https://github.com/AsahiLinux/widevine-installer && cd widevine-installer
curl -o lacros.squashfs https://commondatastorage.googleapis.com/chromeos-localmirror/distfiles/chromeos-lacros-arm64-squash-zstd-120.0.6098.0
unsquashfs -q lacros.squashfs 'WidevineCdm/*'
python3 widevine_fixup.py squashfs-root/WidevineCdm/_platform_specific/cros_arm64/libwidevinecdm.so libwidevinecdm.so
mkdir -p out/gmp-widevinecdm/system-installed
cp libwidevinecdm.so squashfs-root/WidevineCdm/manifest.json squashfs-root/WidevineCdm/LICENSE out/
ln -s ../../libwidevinecdm.so ../../manifest.json out/gmp-widevinecdm/system-installed/
ssh root@tablet mkdir -p /var/lib/widevine && scp -r out/* root@tablet:/var/lib/widevine/
```

On the tablet:

```sh
apk add flatpak xdg-desktop-portal xdg-desktop-portal-wlr
flatpak remote-add --if-not-exists flathub https://dl.flathub.org/repo/flathub.flatpakrepo
flatpak install -y flathub org.mozilla.firefox
flatpak override --system org.mozilla.firefox \
    --filesystem=/var/lib/widevine:ro \
    --env=MOZ_GMP_PATH=/var/lib/widevine/gmp-widevinecdm/system-installed
# prefs (once): ~/.var/app/org.mozilla.firefox/.mozilla/firefox/<profile>/user.js
#   user_pref("media.gmp-widevinecdm.version", "system-installed");
#   user_pref("media.gmp-widevinecdm.visible", true);
#   user_pref("media.gmp-widevinecdm.enabled", true);
#   user_pref("media.gmp-widevinecdm.autoupdate", false);
#   user_pref("media.eme.enabled", true);
flatpak run org.mozilla.firefox about:addons     # Plugins → "Widevine Content Decryption Module … 4.10.2662.3"
```

* Test pages before Netflix: Shaka Player demo (Widevine assets), Bitmovin DRM demo; `about:support`
  → *Media* shows the CDM.
* Netflix on ARM Linux: use a **ChromeOS user agent** for netflix.com (Asahi's documented workaround),
  e.g. `Mozilla/5.0 (X11; CrOS aarch64 15633.69.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36`
  via a per-site UA-switcher extension (a global `general.useragent.override` breaks other sites).
* If a service rejects the CDM (revoked/too old version): extract a newer `libwidevinecdm.so` the same way
  from a current ChromeOS **recovery image** of an ARM64 Chromebook (`/opt/google/chrome/WidevineCdm/…/cros_arm64/`
  in the ROOT-A partition) and run the same fixup.
* Orbit integration: a "media" app kind in the device service that starts
  `flatpak run org.mozilla.firefox --kiosk <url>` on workspace 3 (like `/apps/web` does for Chromium).

## 4. Resolution caps at L3 (what to tell users)

| Service | Browser on Linux, L3 | Notes |
|---|---|---|
| Netflix | 720p max (Firefox/Chrome), frequently 540p | ChromeOS UA needed on ARM; 1080p only in Edge/Safari/apps with L1 |
| Prime Video | SD (~480p) on Linux | may refuse some titles |
| Disney+ | up to 720p in browsers | HD/4K only on L1 devices |
| YouTube (rentals) | SD/HD depends on title | free YouTube needs no DRM |

(Values are the commonly reported limits of these services for Linux browsers; they change without
notice — record what the tablet actually gets.)

## 5. Test checklist

- [ ] CDM file loads in Flatpak Firefox (about:addons shows Widevine 4.10.2662.3)
- [ ] Shaka/Bitmovin Widevine demo plays
- [ ] Netflix with ChromeOS UA plays; note resolution (Ctrl+Alt+Shift+D overlay) and CPU load
- [ ] Prime Video / Disney+ play; note resolution
- [ ] RAM use with Orbit + Flatpak Firefox playing (2.8 GB total)
