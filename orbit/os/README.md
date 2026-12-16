# Orbit OS

A minimal Linux image that boots straight into the Orbit client, full-screen. The first target is
the **Lenovo Tab 4 8 Plus** (TB-8704F / TB-8704X, Snapdragon 625 = `msm8953`, Adreno 506, 3 GB RAM),
which Lenovo stopped updating at Android 8.1. The same package also runs on other postmarketOS
devices, and there is a quicker path for any old laptop, mini PC or Raspberry Pi.

**Read the "Honest status" section before you unlock anything.** On the tablet, the
[Android fallback](android-fallback.md) gets you most of the benefit today, with no risk.

## What you get

```
┌──────────────────────────── Orbit OS (≈ 400–550 MB RAM in use) ────────────────────────────┐
│  cog (WPE WebKit)  ── Orbit client (Svelte PWA served by your hub) ── WebSocket ── hub    │
│  cage   Wayland kiosk compositor: one full-screen app, touch, rotation                    │
│  seatd · NetworkManager · PipeWire · zram swap (1 GiB zstd) · OpenRC                      │
│  postmarketOS (Alpine Linux) · mainline kernel for msm8953                                │
└──────────────── optional: Waydroid (Android apps in a container, +0.7–1.2 GB) ────────────┘
```

- **Boots into Orbit** — no launcher, no lock screen, no app store. `orbit-kiosk` OpenRC service runs
  the session as the unprivileged user `orbit` (this is the autologin), and `supervise-daemon` restarts
  it if the browser ever exits or crashes (the watchdog). Optional daily restart at 04:00 to give
  memory back.
- **WPE WebKit via `cog`** instead of Chromium: WPE is WebKit built for embedded screens, roughly half the
  RAM of a Chromium kiosk and without Chromium's GPU process.
- **Tuned for 3 GB**: 1 GiB zstd zram swap, `schedutil` CPU governor, zram-friendly `vm.*` sysctls,
  and unneeded services (modem manager, avahi, cups-browsed…) disabled.
- **Optional Android apps** via Waydroid (`orbit-kiosk-waydroid`) — see [waydroid.md](waydroid.md).
- **Optional USB printing** for the badge station (`orbit-kiosk-printing`) — see "Badge printing" below.

## Honest status — read this first

| Topic | Reality |
|---|---|
| **Netflix / Prime / Disney+ in HD** | **Not possible on any open OS.** HD streaming needs Widevine **L1**, which is tied to the vendor's signed Android + TrustZone. On Linux the best case is Widevine **L3** in Chromium/Firefox → Netflix in a browser at ~**720p max** (often less). WPE WebKit/cog has **no** Widevine at all, so Netflix will not play in the Orbit kiosk browser. Waydroid is L3 and uncertified (see below). **If finishing a series in HD on this tablet matters, keep stock Android** and use the [Android fallback](android-fallback.md). |
| **Bootloader unlock** | Required to install Orbit OS. It **wipes all data**, and on many Android devices it also **downgrades Widevine L1 → L3 even if you go back to stock**. Do it only if you accept losing HD streaming on this tablet. |
| **Hardware support on the Tab 4 8 Plus** | Depends entirely on the postmarketOS port status for this exact model. We have **not** verified a working pmaports device package for TB-8704F/X. Check (1) the postmarketOS device list: <https://wiki.postmarketos.org/wiki/Devices> — search "Lenovo Tab 4" / "tb8704"; (2) the msm8953 SoC page: <https://wiki.postmarketos.org/wiki/Qualcomm_Snapdragon_450/625/626/632_(MSM8953)>; (3) the msm8953-mainline project on GitHub. The sibling Tab 4 10 Plus (TB-X704, same SoC) has had community port work, which helps but does not mean the 8" panel/touch/battery are supported. |
| **Typical msm8953 mainline state** (varies per device) | Usually working: CPU, GPU (freedreno, Adreno 506), display (if the panel driver exists), touch, Wi-Fi/Bluetooth (wcn36xx), USB, eMMC, battery readout. Often partial or missing: audio routing, suspend/deep sleep (battery life!), hardware video decode, cameras, modem (TB-8704X). **Battery life will likely be worse than Android** until suspend works. |
| **No port for your device?** | Porting is real work: a device tree for the panel, touchscreen, charger and buttons — days to weeks for someone experienced. Ask in the postmarketOS Matrix/IRC msm8953 channel before starting. Meanwhile use the generic path on a laptop/Pi to develop and test. |
| **On-screen keyboard** | cage has no built-in on-screen keyboard. Use a Bluetooth/USB keyboard, or rely on the Orbit client's own touch input (voice, quick actions). A full OSK (squeekboard) needs a phosh-style compositor (+~80 MB). |
| **WhatsApp** | Orbit talks to WhatsApp through the hub (WhatsApp Business Cloud API), so the Orbit inbox works everywhere. The personal WhatsApp app needs Waydroid (as a linked device) or WhatsApp Web in a full browser. |
| **"Faster than an A16"** | In raw compute the Snapdragon 625 (2016) is many times slower than Apple's A16 — no OS changes that. What Orbit OS does is make the *experience* feel instant: the hub does the heavy work (AI, messaging, scheduling), the client is a tiny PWA (< 60 KB JS) rendered by a light browser with nothing else competing for 3 GB of RAM. |

## RAM budget (Tab 4 8 Plus, 3 GB; estimates — measure with `orbit-tune report`)

| Component | Approx. RSS |
|---|---|
| Kernel, firmware, OpenRC, udev, logging | 120–180 MB |
| NetworkManager + wpa_supplicant, seatd, dbus | 25–40 MB |
| PipeWire + WirePlumber | 15–25 MB |
| cage (wlroots compositor) | 15–25 MB |
| cog + WPE WebKit (UI, web, network processes) running the Orbit client | 180–300 MB |
| **Orbit OS total** | **≈ 400–550 MB** (stock Android 8.1 on this tablet idles at ~1.3–1.6 GB) |
| zram swap (1 GiB of compressed pages, ~3:1) | holds ~1 GB of cold pages in ~330 MB of RAM |
| Waydroid running (Android 11 container + one app) | +700 MB – 1.2 GB |
| Chromium kiosk instead of cog (if you need Widevine L3) | +150–250 MB |

## Layout of this directory

| Path | What |
|---|---|
| `pmaports/orbit-kiosk/APKBUILD` | Alpine/postmarketOS package: dependencies, files, `-waydroid` and `-printing` subpackages |
| `pmaports/orbit-kiosk/orbit-kiosk.initd` / `.confd` | OpenRC service (supervise-daemon watchdog) and its settings (`ORBIT_URL`, mode, scale, rotation…) |
| `pmaports/orbit-kiosk/orbit-kiosk-session` | Session script: waits for the hub, runs `cage -- cog`, daily restart, first-boot setup page |
| `pmaports/orbit-kiosk/orbit-tune`, `orbit-tune.initd`, `90-orbit.conf` | CPU governor, zram-init config, service trimming, sysctls, `orbit-tune report` |
| `pmaports/orbit-kiosk/setup.html` | Page shown until `ORBIT_URL` is set (shows the device IP and the commands to finish setup) |
| `generic/setup-kiosk.sh` | Same kiosk on Debian / Ubuntu / Raspberry Pi OS (cage + cog, or Chromium fallback) |
| `android-fallback.md` | Run Orbit on the stock Android tablet today (PWA, kiosk apps, debloat, LineageOS) |
| `waydroid.md` | Android apps inside Orbit OS |

## Path A — try it on any laptop / mini PC / Raspberry Pi (10 minutes)

Best way to develop and to see how the kiosk feels before touching the tablet.

```bash
# Debian 12+, Ubuntu 22.04+, Raspberry Pi OS (bookworm) — fresh "Lite"/server install is ideal
git clone <your Orbit repo> && cd orbit/os/generic
sudo ./setup-kiosk.sh --url https://orbit.example.com
#   --browser chromium   force Chromium (needed for Widevine L3 / Netflix ~720p on x86)
#   --rotate 90          rotate the screen
#   --uninstall          remove it again
```

It installs `cage` + `cog` (or Chromium if cog is not packaged), creates the `orbit` user, a systemd unit
that runs the kiosk on tty1 with a logind session (autologin), `Restart=always`, zram (zram-tools) and the
same sysctls. Re-running is safe (idempotent). Logs: `journalctl -u orbit-kiosk -f`.

## Path B — build Orbit OS with postmarketOS

### 1. Install pmbootstrap (on a Linux PC; macOS/Windows: use a Linux VM)

```bash
pipx install pmbootstrap          # or: git clone https://gitlab.postmarketos.org/postmarketOS/pmbootstrap.git
pmbootstrap --version
```

### 2. Initialise the work environment

```bash
pmbootstrap init
```

Answer:
- **Channel**: `edge` (most msm8953 ports live in *testing* and are only built for edge).
- **Vendor / device**: `lenovo` → your device if it is listed (e.g. a `tb8704`-style codename).
  Not listed → see "No port for your device?" above. For testing without hardware pick
  **`qemu-amd64`** (runs in a VM, step 5), or **`generic-x86_64`** for an old x86 laptop, or the
  Raspberry Pi device that matches your board (names differ between pmbootstrap versions — pick from the list).
- **User interface**: **`none`** (Orbit is the UI; no Phosh/Plasma).
- **Extra packages**: leave empty (we add ours next). **SSH**: enable (you need it for first-boot setup).

### 3. Add and build the Orbit package

```bash
cp -r orbit/os/pmaports/orbit-kiosk "$(pmbootstrap config aports)/temp/"
pmbootstrap checksum orbit-kiosk     # only needed if you edited files
pmbootstrap build orbit-kiosk
```

Every dependency name in the APKBUILD is listed in its header comment; if a build fails with
"unable to select packages", check that name for your Alpine release with `apk search -x <name>` or
<https://pkgs.alpinelinux.org> and adjust.

### 4. Create the image

```bash
pmbootstrap install --add orbit-kiosk          # asks for the user password
# Writing to an SD card / USB disk directly (laptops, Pi): add --disk=/dev/sdX  (older versions: --sdcard)
```

### 5a. Test in a VM (qemu-amd64)

```bash
pmbootstrap qemu --image-size=4G
```

### 5b. Flash the tablet (fastboot)

> Back up everything first. Unlocking wipes the tablet and may permanently lose Widevine L1.

1. Android → Settings → About → tap *Build number* 7× → Developer options → enable **OEM unlocking** and
   **USB debugging**.
2. `adb reboot bootloader`, then `fastboot flashing unlock` (some Lenovo firmwares use
   `fastboot oem unlock-go`). Confirm on the tablet. It wipes and reboots.
3. Follow your device's wiki page. For msm8953 mainline ports this is usually:
   ```bash
   pmbootstrap flasher flash_lk2nd      # lk2nd: small secondary bootloader most msm8953 ports use
   # reboot into lk2nd's fastboot (often: hold Volume Down while powering on)
   pmbootstrap flasher flash_rootfs
   pmbootstrap flasher flash_kernel
   fastboot reboot
   ```
   If the wiki says otherwise, the wiki wins.

### 6. First boot

1. The tablet boots to an **"Orbit OS is running"** page that shows its IP.
2. Plug it into your PC by USB and `ssh <user>@172.16.42.1` (postmarketOS USB networking).
3. Wi-Fi: `sudo nmcli device wifi connect "<SSID>" password "<password>"`
4. Point it at your hub (the `?platform=orbit-os` hint lets the client label the device):
   ```bash
   sudo sed -i 's|^ORBIT_URL=.*|ORBIT_URL="https://orbit.example.com/?platform=orbit-os"|' /etc/conf.d/orbit-kiosk
   sudo rc-service orbit-kiosk restart
   ```
5. The Orbit client opens. Pair it with the 6-digit code shown on another Orbit device.

Useful later:

| Task | Command |
|---|---|
| Settings (URL, scale, rotation, mode `cage`/`drm`, daily restart) | `sudo vi /etc/conf.d/orbit-kiosk` then `sudo rc-service orbit-kiosk restart` |
| Logs | `tail -f /var/log/orbit-kiosk.log` |
| Memory / governor / swap check | `sudo orbit-tune report` |
| Updates | `sudo apk upgrade -a` |
| Screen too small/large | adjust `ORBIT_COG_ARGS="--device-scale=1.5"` (flag name: check `cog --help`) |
| Debug shell on the device | Ctrl+Alt+F2 works while `ORBIT_CAGE_ARGS` contains `-s` |

## Remote desktop to your Mac / PC from Orbit OS

The desktop [helper](../helper/README.md) exposes `remote_desktop`: it starts **Sunshine** on the
computer and returns its address. On Orbit OS install Moonlight with Waydroid (Android app) or as a
native client where packaged (`apk search moonlight`), then connect to that address. Over the internet,
use Tailscale on both ends.

## Badge printing (Pantum BP2310 kiosk)

The badge station (`orbit/badges`) can run next to the kiosk. Install `orbit-kiosk-printing`
(CUPS + cups-filters + ipp-usb) for USB printing. Caveat: Pantum's CUPS driver for the USB-only BP2310 is
published for x86/x86_64; on the ARM tablet it only works if the printer speaks driverless IPP-over-USB
(check with `ipp-usb check`) or with an experimental x86 emulation layer. The reliable setup is the
station on a small x86 box (or the Debian path above on an old laptop) with the tablet as the kiosk
screen. See `badges/SPEC.md`.

## Security notes

- The kiosk user has no password, no login shell and is not in `wheel`; the browser is the only thing it runs.
- Keep SSH key-only after setup (`/etc/ssh/sshd_config`: `PasswordAuthentication no`) or disable sshd.
- The device token for Orbit lives in the browser's storage under `/var/lib/orbit`; revoke the device
  from Orbit → Devices if the tablet is lost.
