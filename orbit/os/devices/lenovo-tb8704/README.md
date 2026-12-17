# Orbit OS on the Lenovo Tab 4 8 Plus (TB-8704) — mainline port

Status: **stage 1 boots on the real tablet** (2026-12-17, from RAM via `fastboot boot`, nothing flashed).

| Checked on the tablet | Result |
|---|---|
| lk2nd with the TB-8704 entry | runs (`fastboot getvar product` → `lk2nd-msm8953`) |
| Mainline 7.1.3 kernel + this DTS | boots; 8 CPUs, 2.8 GB RAM, cpufreq 652–2016 MHz via CPR |
| Display (bootloader framebuffer) | works, 1200×1920 |
| eMMC | all 51 partitions visible (not mounted) |
| microSD controller | probes (mmc1) |
| Touch | Goodix GT9111 (ID 9111, fw 202d) registers as input |
| Volume up / hall sensor (gpio-keys) | registered |
| USB device mode | works: Mac sees "Orbit OS TB-8704 debug" (CDC-NCM), ping ~1.5 ms |
| Boot time to test system (stage 1d) | 2.3 s (16.4 s before PON/charger/FG were built in) |
| Touch events (30 s live test) | ~14,800 events from taps/swipes |
| Volume down (PON RESIN) / volume up (gpio-keys) | press events received |
| Power key (PON) | registers as `pm8941_pwrkey`; live event test inconclusive, re-test |
| **Full Orbit OS from microSD (stage 2c)** | **boots**: Alpine edge + Phosh, unlock PIN works, GPU (Adreno 506, Mesa) in use, 357 MB RAM used at idle, charging; Wi-Fi was greyed out (`qcom,wcn3680b` is not a known iris, fixed to `qcom,wcn3680`), Venus firmware path fixed |
| **Display, real driver (stage 2b)** | **works**: MSM DPU + DSI + generated NT51021B driver, 1200×1920, white fill and brightness 30↔255 confirmed by eye |
| Battery (PMI8950 FG) | 94 %, 4.396 V, 33 °C, health good, 4850 mAh design |
| Charger (smbchg) | charging from a Mac port (CDP), up to 1.5 A, 4.40 V limit |

Display lessons (stage 2a/2b): the NT51021B takes brightness in page-0 register 0x9F (unlock
`0x8f 0xa5`, page `0x83 0x00` / `0x84 0x00`, value, lock `0x8f 0x00`), not DCS 0x51; it does
not answer DSI reads; console blanking must be off (`consoleblank=0`).

Fixed on the way: PM8953 S3 must be 1.224 V — the downstream 1.225 V is not a step of that
regulator and made the whole RPM regulator probe fail (no USB, touch or eMMC).
Report of the first fully working boot: [`reports/2026-12-17-stage1c-first-boot.txt`](reports/2026-12-17-stage1c-first-boot.txt).

No TB-8704 support existed upstream (checked 2026-12-16: msm8953-mainline `7.1.3/main`,
pmaports mirror, lk2nd `main`). Everything here was derived from the tablet's own
downstream device tree, read over adb without root from LineageOS 18.1 — see
[`orbit/badges/driver/hardware/tab4-tb8704x.txt`](../../../badges/driver/hardware/tab4-tb8704x.txt).

| File | What |
|---|---|
| `msm8953-lenovo-tb8704.dts` | Mainline device tree (template: `sdm450-lenovo-tbx605f.dts`, Lenovo Tab M10) |
| `lenovo-tb8704.config` | Kernel config fragment on top of `defconfig msm8953.config` |
| `lk2nd-tb8704.patch` | lk2nd entry: picks our DTB on board-id MTP 8/0 by the panel name |
| `initramfs/init` | Stage-1 debug system: status screen, USB network, telnet shell, hardware report |
| `build.sh` | Builds `out/lk2nd.img` and `out/orbit-boot.img` (never flashes anything) |
| `tools/tb8704-boot.sh` | One-step test boot from the Mac (see below) |
| `tools/build-rootfs.sh` | Builds the full Orbit OS microSD image on the Mac (Docker) |
| `tools/flash-sd.sh` | Writes that image to the microSD through the tablet |
| `kernel/panel-lenovo-tb8704-innolux.c` | Generated NT51021B panel driver (stage 2a) |
| `initramfs/reboot-bootloader.c` | Restart straight into fastboot from the test system |

## Hardware map

| Block | Part | Mainline | Stage |
|---|---|---|---|
| SoC | MSM8953 (Snapdragon 625), msm-id 293, board-id MTP 8/0 | yes | 1 |
| Display | Innolux 8" 1200×1920, Novatek NT51021B, DSI video, 4 lanes; reset GPIO 63, enable GPIO 61, backlight-enable GPIO 46, brightness by DCS | no panel driver → generate one | 1: bootloader framebuffer · 2: real driver |
| Panel power | PMI8950 LAB/IBB 5.5 V, L17 (VCI 2.85 V), L6 (1.8 V) | yes | 1 (forced on) |
| Touch + pen | Goodix GT9xx @ i2c_3 0x5d, IRQ GPIO 65, reset GPIO 64, power GPIO 131 | yes (`goodix`) | 1 |
| Keys | Power (PON), Vol− (RESIN), Vol+ GPIO 85, hall sensor (cover) GPIO 44 | yes | 1 |
| Storage | eMMC (sdhc_1), microSD (sdhc_2, CD GPIO 133) | yes | 1 |
| Charger / gauge | PMI8950 smbcharger + FG, 4850 mAh Sunwoda, 4.40 V | yes (`qcom_smbx`, `qcom_fg`) | 1 (modules) |
| Wi-Fi / BT | WCN3680B (802.11ac) via WCNSS | yes (`wcn36xx`), needs firmware from the tablet | 2 |
| GPU | Adreno 506 | yes (freedreno), zap shader from the tablet | 2 |
| USB-C | TI TUSB422 Type-C/PD @ i2c_5 0x20 | **no driver** | 1: device mode only · 3: host mode (printer) |
| Audio | PM8953 codec via ADSP (q6), 2x AW87318 speaker amps (GPIO 134/6) on HPH_L/R | yes (`apq8016_sbc`, `aw8738`) | next: [research/AUDIO.md](research/AUDIO.md) |
| Sensors | accel (BMA2x2) + LTR-55x light/prox behind the ADSP sensor core; SX9310 SAR on i2c_8 | out of tree (`qcom_smgr`) | [research/SENSORS.md](research/SENSORS.md) |
| Cameras, LED, display out, Bluetooth UI, Widevine | IMX219/OV5695, PMI8950 LED, … | partial | [research/](research/README.md) |
| Suspend | | unknown | later |

## Full Orbit OS on microSD (Alpine edge + Phosh)

Built on the Mac, written to the card through the tablet, booted by the debug initramfs:

1. `tools/tb8704-boot.sh --stay` — boot the debug system and keep it (card not in use)
2. `tools/build-rootfs.sh` — needs Docker Desktop running. Builds Alpine edge (arm64, native
   on Apple silicon) with Phosh, squeekboard, settings, console, Chromium, NetworkManager,
   freedreno, PipeWire, BlueZ and SSH; adds the kernel modules from the images branch and
   this tablet's firmware from the Kingston backup (`modem.img`, `system.img`: WCNSS, zap
   shader, Venus, ADSP, Wi-Fi NV), which never leaves the Mac. Output
   `/Volumes/PHE/orbit-os/orbit-os-tb8704.img.gz`. User `orbit`, default password and Phosh
   unlock PIN `147147` (change with `passwd`). SSH key for the USB link in
   `~/Orbit/tb8704-port/ssh/`.
3. `tools/flash-sd.sh` — writes the card through the tablet over USB. Only `/dev/mmcblk1`,
   only if the kernel reports type SD and it is smaller than the eMMC; asks for `yes`; reads
   the card back and compares SHA-256.
4. `tools/tb8704-boot.sh` — the debug initramfs finds `LABEL=orbitroot`, waits 5 s (telnet
   `touch /stay` to stop) and switches to it. First boot grows the partition to the card.
   If the card is missing or broken it stays in the debug system.

## Test boot in one step: `tools/tb8704-boot.sh`

Run on the Mac the tablet is plugged into. It fetches the newest images from the
`claude/tb8704-images` branch (checksums verified), gets the tablet into fastboot from
wherever it is (LineageOS via adb, the Orbit test system via its `reboot-bootloader` helper,
or already in fastboot/lk2nd), loads lk2nd and the Orbit image into RAM, waits for the USB
network and saves the tablet's hardware report under `~/Orbit/tb8704-port/reports/`.
Nothing is flashed. Images before stage 2a have no `reboot-bootloader`: from those, hold
power ~10 s once.

Known limitation: with the Orbit OS microSD inserted, LineageOS hangs while restarting
(`adb reboot bootloader` never reaches fastboot; long power press recovers). Remove the card
for that restart, re-insert it once lk2nd is up.

Known limitation: `reboot-bootloader` still lands in Android. Both restart-reason paths are
in place and bound (PM8953 PON spare register and the IMEM word at 0x0860065c that Lenovo's
aboot reads), but mainline resets through PSCI SYSTEM_RESET (a cold reset; this firmware has
PSCI 1.0, no SYSTEM_RESET2), which most likely clears both. Android drops PS_HOLD for a warm
reset instead. `tb8704-boot.sh` covers it: if the tablet comes up in Android it sends
`adb reboot bootloader` itself (about 30 s extra, no button presses).

Stage 2a lesson: the kernel is unpacked at 0x80000000 and must end below the no-map
region at 0x83300000. With DRM built in on top of the full arm64 defconfig it reached
52.9 MiB, overlapped that region and the tablet silently reset into Android. The build now
adds `no-unused-drivers.config` (29.2 MiB) and fails if the kernel would overlap again.

## Test boot by hand (writes nothing to the tablet)

The bootloader is already unlocked (LineageOS is installed). `fastboot boot` loads an image
into RAM for one boot only; the boot partition, LineageOS and all data stay as they are.

```bash
# on the Mac, with the tablet on USB and USB debugging allowed
adb reboot bootloader            # tablet shows the Lenovo fastboot screen
fastboot boot out/lk2nd.img      # lk2nd starts from RAM, shows its own fastboot menu
fastboot boot out/orbit-boot.img # mainline kernel + debug initramfs from RAM
```

Expected: the screen keeps the boot logo, then shows the Orbit stage-1 text. The Mac gets a new
USB network adapter ("Orbit OS TB-8704 debug") with address 172.16.42.2; then:

```bash
nc 172.16.42.1 2323 > tb8704-stage1-report.txt   # hardware report incl. dmesg
telnet 172.16.42.1                               # shell (macOS: `nc 172.16.42.1 23` if telnet is missing)
```

To get back: hold **Power ~10 s**. The tablet restarts into LineageOS.

If the screen goes black and no USB adapter appears within ~1 min: hold Power ~10 s, boot
LineageOS, and read the previous kernel's log from pstore (ramoops is enabled in stage 1) if
it survived; otherwise retry with `loglevel=7` already set and photograph the screen.

## Next stages

1. **Stage 1 — first light** (this): kernel boots, screen, touch, keys, eMMC visible, USB shell.
2. **Stage 2 — real display + Wi-Fi + GPU:** generate the NT51021B panel driver from the
   downstream `qcom,mdss-dsi-on-command` (linux-mdss-dsi-panel-driver-generator), enable `&mdss`,
   copy firmware (WCNSS, zap shader, ADSP, Venus) from the tablet, Alpine/postmarketOS rootfs
   with the `orbit-kiosk` package (`orbit/os/pmaports/orbit-kiosk`).
3. **Stage 3 — USB host for the Pantum printer:** TUSB422 role handling (it is TCPCI-based:
   try the generic `tcpci` driver, else force host mode with PMI8950 OTG VBUS), then
   `@orbit/pantum-driver/node` over `/dev/usb/lp0`, and the charge-while-host test.
4. **Stage 4 — install:** lk2nd into the boot partition, Orbit OS on userdata/system; only once
   stages 1–3 pass and after a full backup of the tablet.
