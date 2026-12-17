# TB-8704 hardware research (audio, sensors, Bluetooth, display out, Widevine, LED, cameras)

Research for the next bring-up steps of the mainline port (msm8953-mainline `7.1.3/main`
`7213855948c7`, our `msm8953-lenovo-tb8704.dts`). Nothing here has been tested on the tablet yet.

| Topic | Doc | Patch / files to try first | Confidence |
|---|---|---|---|
| Audio | [AUDIO.md](AUDIO.md) | `patches/0001-dts-audio.patch`, `kernel/audio.config`, `audio/ucm2/`, `audio/pipewire/` | high (speakers), medium (jack, 2nd mic) |
| Sensors + auto-rotate | [SENSORS.md](SENSORS.md) | `patches/0002-dts-sensors.patch`, then the 5 SMGR/QRTR kernel patches, `sensors/orbit-autorotate.mjs` | medium-high |
| Bluetooth | [BLUETOOTH.md](BLUETOOTH.md) | `btmgmt public-addr` / `local-bd-address`, `bluetooth/orbit-bluetooth.mjs` | high |
| External display | [DISPLAY-OUT.md](DISPLAY-OUT.md) | `display-out/mirror-browser.sh`; wired: `patches/0004-dts-usb-role-switch.patch` + `display-out/usb-host.sh` | high (browser), medium (USB host) |
| Widevine | [WIDEVINE.md](WIDEVINE.md) | Flatpak Firefox + Asahi-extracted CDM | medium |
| Notification LED | [LED.md](LED.md) | `patches/0003-dts-led.patch`, `kernel/led.config`, `led/orbit-led.sh` | medium |
| Cameras | [CAMERA.md](CAMERA.md) | `patches/0005-dts-camera.patch`, `kernel/camera.config` | medium |

## Applying the DTS patches

The patches are a series against the current DTS (0001 applies alone; 0002-0005 need their
predecessors). Each step was compiled with `dtc` against the 7.1.3 headers.

```sh
cd <repo root>
git apply orbit/os/devices/lenovo-tb8704/research/patches/0001-dts-audio.patch
# … 0002 sensors, 0003 LED, 0004 USB role switch, 0005 cameras
cat orbit/os/devices/lenovo-tb8704/research/kernel/{audio,led,bluetooth}.config >> orbit/os/devices/lenovo-tb8704/lenovo-tb8704.config
```

The config fragments must be merged **after** `no-unused-drivers.config` (they re-enable things it
turns off: `SND_SOC_APQ8016_SBC`, `PWM`, `LEDS_GPIO`, `TYPEC_TCPM`, `VIDEO_OV5695`, `SPI`); appending them
to `lenovo-tb8704.config` does that because `build.sh` merges it last.

## Main sources

* Downstream Lenovo kernel (LineageOS 17/18 for TB-8704/TB-X704):
  https://github.com/lenovo-devs/android_kernel_lenovo_msm8953 (branch `lineage-17.1`, `331772c6`),
  `arch/arm/boot/dts/qcom/tb8704/`, `sound/soc/msm/msm8952.c`, `sound/soc/codecs/msm8x16-wcd.c`,
  `arch/arm64/configs/lineageos_tb8704_defconfig`
* LineageOS device tree: https://github.com/LineageOS/android_device_lenovo_TB8704 (branch
  `lineage-17.1`): `configs/audio/mixer_paths_mtp.xml`, `sensors/sensor_def_qcomdev.conf`,
  `proprietary-files.txt`, overlays
* Independent mainline port of the TB-8704**F** (Linux 6.12 + Android 16), SnisLab:
  https://github.com/SnisLab/linux_lenovo_TB8704 (branch `tb8704f/6.12.y`, DTS
  `apq8053-lenovo-tb8704f.dts`), https://github.com/SnisLab/tb8704f-build (UCM, configs, tests),
  https://github.com/SnisLab/android_device_lenovo_TB8704 (`docs/M5-NOTES.md`). Found after our README's
  "no TB-8704 support upstream" check (2026-12-16) — worth comparing for every subsystem.
* msm8953-mainline kernel and UCM: https://github.com/msm8953-mainline/linux (`7.1.3/main`),
  https://github.com/msm8953-mainline/alsa-ucm-conf
* postmarketOS pmaports (gitlab.com mirror; gitlab.postmarketos.org was not reachable from the research
  environment): `device/community/soc-qcom-msm8953`, `device/testing/device-lenovo-tb-x704f`, `main/bootmac`
