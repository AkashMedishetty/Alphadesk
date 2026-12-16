# Android apps on Orbit OS (Waydroid)

[Waydroid](https://waydro.id) runs a full Android system (LineageOS-based, Android 11 in current images)
inside an LXC container on the Linux kernel, and shows Android apps as Wayland windows. It is how Orbit OS
runs apps such as WhatsApp (as a linked device), Moonlight, a vendor's event app, or a payment terminal
companion app.

## Cost

| | |
|---|---|
| RAM while running | **+700 MB to 1.2 GB** (Android system ~600–800 MB + each app). On a 3 GB tablet that leaves room for Orbit + one or two Android apps; zram helps. |
| Storage | ~1.5–2 GB for the Android images |
| CPU / battery | Android's own background services keep running while the container is up — **stop the session when you don't need Android apps** (`waydroid session stop`). |
| Kernel | Needs **binder** (`CONFIG_ANDROID_BINDERFS` or binder IPC). Check: `zcat /proc/config.gz \| grep -i binder`. Many postmarketOS device kernels enable it; if not, the device kernel config must be changed. |
| GPU | Uses the host GPU through Mesa (freedreno on Adreno 506) — works on mainline msm8953 when the host GPU works. Without GPU acceleration Waydroid falls back to software rendering (slow). |

## What does NOT work (be realistic)

- **Play Integrity / SafetyNet fail.** Waydroid is an uncertified device. Consequences: many **banking**
  and **payment** apps refuse to run, some games refuse, and the Play Store may hide apps that require a
  certified device (**Netflix** is often hidden or refuses to play).
- **Widevine is L3 at best** → no HD streaming in Android apps either. See the "Honest status" table in
  [README.md](README.md).
- **Camera, GPS, telephony/SMS** are limited or absent inside the container.
- **Google apps (GApps)**: images are available "with GApps", but you must register the device ID with
  Google (`waydroid prop` / the Google device-registration page shown by `waydroid`) before the Play Store
  works, and Google may still flag it. Open-source alternatives: F-Droid, Aurora Store (anonymous Play
  downloads; apps that need Play services may still fail).

## Install

On Orbit OS (postmarketOS):

```bash
sudo apk add orbit-kiosk-waydroid          # pulls in the waydroid package
sudo rc-update add waydroid-container default
sudo rc-service waydroid-container start
sudo waydroid init                          # downloads Android images (~1 GB). With Google apps:
                                            #   sudo waydroid init -s GAPPS
```

In the kiosk, Waydroid needs to draw into the same Wayland session as Orbit. Two ways:

1. **Multi-window off, full-screen app switching (recommended on 8" tablets).** Start the Waydroid session
   from SSH or a helper script as the `orbit` user inside the running cage session:
   ```bash
   sudo -u orbit env XDG_RUNTIME_DIR=/run/user/$(id -u orbit) WAYLAND_DISPLAY=wayland-0 waydroid session start &
   sudo -u orbit env XDG_RUNTIME_DIR=/run/user/$(id -u orbit) WAYLAND_DISPLAY=wayland-0 waydroid app launch com.whatsapp
   ```
   cage shows one full-screen window at a time; closing the Android app returns to Orbit.
   (The Wayland socket name may be `wayland-1`; check `ls /run/user/$(id -u orbit)`.)
2. **Show the full Android UI**: `waydroid show-full-ui` — useful once for setup (Play Store, logins).

Install apps:

```bash
waydroid app install some-app.apk           # sideload an APK
waydroid app list
```

## Tips for 3 GB devices

- Keep the Orbit kiosk as the main screen; start Waydroid only when needed:
  `waydroid session stop` frees the RAM again.
- Limit Android's background apps: `waydroid prop set persist.waydroid.multi_windows false` (single window
  mode suits cage) and remove Android apps you don't use from the container.
- WhatsApp: link it as a **companion device** (WhatsApp → Linked devices on your phone) so the phone stays
  the primary. For the agency's business numbers, Orbit's hub-side WhatsApp Business integration is the
  better path — it works on every Orbit device without Waydroid.
- Measure with `sudo orbit-tune report` (shows swap use and the biggest processes) after a day of use.
