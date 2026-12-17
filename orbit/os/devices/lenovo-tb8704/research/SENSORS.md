# Sensors on the TB-8704 (accelerometer, light/proximity, hall, SAR) + auto-rotate

Status: research + patches, not tested on our tablet. Priority 2.

## TL;DR

* **Why `/sys/bus/iio` only shows the PMIC ADCs:** the accelerometer and the light/proximity sensor
  are not on a Linux I2C bus. They belong to the **ADSP's Snapdragon Sensor Core (SSC)**, which
  talks to them itself over BLSP1 QUP4 (GPIO 14/15) and an SPI bus. Android saw them only through
  the ADSP (`CONFIG_SENSORS_SSC=y`); its Linux I2C list was `3-005d` touch, `5-0020` TUSB422,
  `8-0028` SX9310 — nothing else.
* **Parts (from the stock sensor registry):** accelerometer **Bosch BMA2x2** on SSC **SPI 6** (DRI
  GPIO 42); ambient light + proximity **LiteOn LTR-55x** on SSC **I2C 4, address 0x23** (polled); an
  AKM09913 magnetometer entry (I2C 4, 0x0C) that is probably not fitted. Hall: GPIO 44 (cover, works
  today) + GPIO 59 ("holder"). SAR/grip: **Semtech SX9310** on `i2c_8` 0x28, IRQ GPIO 48.
* **Plan A (recommended): read them through the ADSP** with the out-of-tree *Qualcomm Sensor Manager*
  IIO driver (`qcom_smgr`, Yassine Oudjana) + in-kernel sensor registry (`qcom_sns_reg`, Alexey
  Minnekhanov). Proven on a TB-8704F (SnisLab: `qcom-smgr-accel`, `qcom-smgr-prox-light`; their
  Android 16 build has working rotation). Needs 5 kernel patches (2 need small rebases) and
  `sns.reg` from our `persist` backup. The ADSP is the one audio needs anyway.
* **Plan B (fallback, no ADSP sensors):** bit-bang GPIO 14/15 (`i2c-gpio`, as msm8953-xiaomi-mido/
  tissot/daisy/vince do) for the LTR-55x (`ltr501` driver) and GPIO 20-23 (`spi-gpio`) for the
  BMA2x2 (`bmc150-accel-spi`). Lower confidence: the accelerometer wiring is only inferred.
* **Patch to try first:** [`patches/0002-dts-sensors.patch`](patches/0002-dts-sensors.patch) (second
  hall switch, SX9310, a *disabled* bit-banged bus for plan B) — safe, then plan A.
* **Auto-rotate:** [`sensors/orbit-autorotate.mjs`](sensors/orbit-autorotate.mjs), 180 lines of Node
  without dependencies: reads the IIO accelerometer (sysfs or IIO buffer), hysteresis, calls our
  device service `POST /rotate {orientation}`.
* **Confidence:** parts and buses: medium-high (stock registry + SnisLab). Plan A works: high once
  the patches are ported (it runs on the same board). Plan B accelerometer: low-medium.

## 1. Evidence

| # | Source | What it says |
|---|---|---|
| 1 | `orbit/badges/driver/hardware/tab4-tb8704x.txt` (our adb capture of the X model) | I2C devices: `3-005d gt9xx`, `5-0020 tusb422-usb-pd`, `8-0028 sx9310`; input devices incl. `SX9310 Cap Touch`, `hall_sensor` |
| 2 | `lenovo-devs/android_kernel_lenovo_msm8953` `arch/arm64/configs/lineageos_tb8704_defconfig` | `CONFIG_SENSORS_SSC=y`, `CONFIG_INPUT_SX9310=y`; downstream `msm8953.dtsi` has `qcom,msm-ssc-sensors` |
| 3 | `LineageOS/android_device_lenovo_TB8704` `sensors/sensor_def_qcomdev.conf` (installed to `/vendor/etc/sensors/`) | `:hardware 8953`; *SSI SMGR Cfg 0 BMI2x2 FIFO*: `spi_bus 0x1006` ("1 indicates spi, 6 indicates spi index"), gpio1 42; *Cfg 3 AKM09913*: i2c_bus 4, address 0x0C; *Cfg 4 LTR55X POLL*: i2c_bus 4, address 0x23; *SSI GPIO*: I2C SDA_1 14, SCL_1 15, RESET 132, ACCEL DRI 42, GYRO DRI 37; axis maps accel `1 2 3`, mag `2 -1 3` |
| 4 | same repo, `overlay/.../config.xml` | `config_automatic_brightness_available = true` + lux tables → a light sensor exists |
| 5 | downstream `tb8704-msm8953.dtsi` | `i2c_8` (BLSP2 QUP4) `sx9310@28`, IRQ GPIO 48 (0x30), `vio-supply = <&pm8953_l5>`; `tb8704-msm8953-pinctrl.dtsi`: `hall_int_pin` = gpio44 **and gpio59**; `tb8704-msm-pm8953.dtsi`: `hall-switch` on GPIO 44 |
| 6 | SnisLab TB-8704F mainline port: [kernel](https://github.com/SnisLab/linux_lenovo_TB8704/tree/tb8704f/6.12.y), [Android tree `sensors/IioSubHal.cpp`, `docs/M5-NOTES.md`](https://github.com/SnisLab/android_device_lenovo_TB8704) | `qcom_smgr` registers `qcom-smgr-accel` (Q16 m/s², buffer only) and `qcom-smgr-prox-light` (proximity channel only, **no illuminance yet**); mount matrix `0,-1,0; -1,0,0; 0,0,1`; reported z = −9.82 m/s² lying flat (sign to check); SX9310 needs `in_proximity1_hardwaregain=1` (stock tuning, electrode above the display = CS1); hall "cover" GPIO 44 + "holder" GPIO 59 |
| 7 | msm8953-mainline 7.1.3 DTS of Xiaomi mido/tissot/daisy/vince/ysl, sdm450 rosy | "We bitbang on &i2c_4 because BLSP is protected by TZ as sensors are normally proxied via ADSP firmware. GPIOs aren't protected." (`i2c-gpio` on GPIO 14/15, BMI160/BMI120/LSM6DS3/LTR559/AK09918 behind it) |

### What to extract from Android first

```sh
adb root && adb shell
dumpsys sensorservice | head -60        # exact part names + vendors per sensor (decisive)
getevent -lp | grep -B2 -A8 -iE 'hall|sx9310'
ls -l /persist/sensors/ ; md5sum /persist/sensors/sns.reg
cat /vendor/etc/sensors/sensor_def_qcomdev.conf | grep -A20 'SSI SMGR Cfg'   # compare with Evidence 3
```

From the backups: `debugfs -R 'dump /sensors/sns.reg sns.reg' persist.img` (plan A needs this file),
`debugfs -R 'dump /system/vendor/etc/sensors/sensor_def_qcomdev.conf s.conf' system.img`, and
`mcopy -i modem.img '::/image/adsp.*' . && strings adsp.b* | grep -iE 'bma2|bmi1|ltr5|akm09|stk3|kxtj'`
(the SSC driver names are compiled into the ADSP image).

## 2. Plan A — sensors through the ADSP (QMI sensor manager)

The SSC exposes the **SMGR** QMI service (service 0x0100, instance `0:1` on MSM8953) and asks the
application processor for its configuration through the **sensor registry** QMI service (Android:
`sensors.qcom` daemon + `/persist/sensors/sns.reg`). Both exist as Linux code:

| Commit (SnisLab `tb8704f/6.12.y`) | Patch | On 7.1.3 |
|---|---|---|
| `fa65605a44ed2c07b6db6902f6b3d29d1f4c8a9b` | net: qrtr: smd: Rename qdev to qsdev | applies |
| `4c5d3f50ee51cac3dafb917e13ffcebcf6ca6d70` | net: qrtr: Turn QRTR into a bus | conflict in `scripts/mod/file2alias.c` (table layout changed), rest applies |
| `c56797dc6ee318c3438eff808fec3c16f0e78de4` | net: qrtr: Define macro to convert QMI version and instance to QRTR instance | applies after the previous |
| `da056ac12f338920fa16717d5ba7d61752f1a16f` | iio: Add Qualcomm Sensor Manager driver | conflict only in `MAINTAINERS` (drop that hunk) |
| `40fa8b06c28608e6ee0c6914fdc8fbba6de6c356` | soc: qcom: in-kernel Sensors Registry (sns-reg) + remoteproc subdev | small conflicts in `drivers/remoteproc/qcom_common.c`, `drivers/soc/qcom/Makefile` |

(checked with `git apply --3way` against msm8953-mainline `7.1.3/main` `7213855948c7`; the first
three are Yassine Oudjana's QRTR-bus series, the sensor manager is his msm8996 work, sns-reg is from
the sdm660-mainline project.)

```sh
cd work/linux
git fetch https://github.com/SnisLab/linux_lenovo_TB8704 tb8704f/6.12.y
git cherry-pick fa65605a44ed 4c5d3f50ee51 c56797dc6ee3 da056ac12f33 40fa8b06c286
#   resolve: file2alias.c (re-add the qrtr_device_id handler in the new table style),
#   MAINTAINERS (skip), qcom_common.c / Makefile (keep both sides)
```

* Config: [`kernel/sensors.config`](kernel/sensors.config) (`QRTR`, `QRTR_SMD`, `IIO_QCOM_SMGR`,
  `QCOM_SNS_REG`, IIO buffers).
* DT: nothing — the driver binds to the QRTR service when the ADSP announces it. `&lpass` must be
  enabled (audio patch 0001 does it).
* Firmware: `/lib/firmware/qcom/sensors/sns.reg` (driver tries `qcom/sensors/sns.reg-lenovo,tb8704`
  first). Add to `tools/build-rootfs.sh`:
  `mkdir -p $FW/qcom/sensors && debugfs -R "dump /sensors/sns.reg $FW/qcom/sensors/sns.reg" /backup/persist.img`
* Test:
  ```sh
  dmesg | grep -iE 'smgr|sns.reg|qrtr'
  grep . /sys/bus/iio/devices/*/name           # qcom-smgr-accel, qcom-smgr-prox-light
  cat /sys/bus/iio/devices/iio:deviceN/in_accel_mount_matrix
  ORBIT_ROTATE_DEBUG=1 node /usr/local/bin/orbit-autorotate.mjs   # prints x y z (m/s²) and the decision
  ```
  Expect |g| ≈ 9.8; flat on the table z ≈ ±9.8. Light: the driver has no illuminance channel yet —
  adding the SMGR "ambient light" data type as `IIO_LIGHT` is a small kernel change (later; only for
  auto-brightness).

## 3. Plan B — bit-banged buses (no ADSP sensor core)

1. Set `status = "okay"` on the `i2c-sensors` node from patch 0002, boot, then
   `i2cdetect -y -r <bus>` (bus number from `ls /sys/bus/i2c/devices/`). Expect `0x23` (LTR-55x);
   `0x0c` would be the magnetometer. If 0x23 answers, the `liteon,ltr559` child binds (`ltr501`
   driver; LTR-553 is register-compatible enough for lux/proximity — verify the part ID register 0x86).
   If the bus is empty: the sensor rail is off — try `vdd-supply = <&pm8953_l10>` always-on, or L22.
2. Accelerometer: the registry puts it on SSC SPI index 6 = BLSP2 QUP2 = **GPIO 20 (MOSI), 21 (MISO),
   22 (CS), 23 (CLK)** (`spi_6_default` in msm8953.dtsi). Only after `dumpsys sensorservice` confirmed a
   Bosch BMA2x2 part: re-enable `CONFIG_SPI` (no-unused-drivers turns it off), add
   ```dts
   spi-sensors {
       compatible = "spi-gpio";
       sck-gpios = <&tlmm 23 GPIO_ACTIVE_HIGH>;
       mosi-gpios = <&tlmm 20 GPIO_ACTIVE_HIGH>;
       miso-gpios = <&tlmm 21 GPIO_ACTIVE_HIGH>;
       cs-gpios = <&tlmm 22 GPIO_ACTIVE_LOW>;
       num-chipselects = <1>;
       #address-cells = <1>;
       #size-cells = <0>;

       accelerometer@0 {
           compatible = "bosch,bma255";        /* or bma250e/bma253/bma280: use the real part */
           reg = <0>;
           spi-max-frequency = <1000000>;
           interrupts-extended = <&tlmm 42 IRQ_TYPE_EDGE_RISING>;
           vdd-supply = <&pm8953_l10>;
           vddio-supply = <&pm8953_l6>;
           mount-matrix = "1", "0", "0", "0", "1", "0", "0", "0", "1"; /* registry axis map 1 2 3 */
       };
   };
   ```
   The chip-ID register (`0x00`) read in the `bmc150-accel` probe log tells the exact variant.
   Plan A and plan B are exclusive: with plan B the ADSP's own sensor init fails (harmless).

## 4. Hall, SAR

* Cover hall (GPIO 44, `SW_LID`) already works via `gpio-keys`. Patch 0002 adds GPIO 59 as
  `SW_DOCK` ("holder"); check what it reacts to with `evtest` (keyboard dock / stand of the
  "Productivity Pack" accessory). If it never changes, drop it.
* SX9310 (`semtech,sx9310`, mainline `drivers/iio/proximity/sx9310.c`): a **SAR grip sensor** for LTE
  power back-off, not a display proximity sensor. Useful as "a hand is on the tablet". After boot:
  `echo 1 > /sys/bus/iio/devices/iio:deviceN/in_proximity1_hardwaregain` (stock tuning, SnisLab t119),
  then `cat in_proximity1_raw` while touching the top bezel.

## 5. Auto-rotate without iio-sensor-proxy

`iio-sensor-proxy` (Alpine `community`, with an OpenRC script) works without systemd, but it only
offers a D-Bus API (nothing in our sway kiosk consumes it), and it wants IIO triggers that the
buffer-only `qcom_smgr` device does not provide. Our device service already has `POST /rotate`
(`landscape`, `portrait`, `landscape-flipped`, `portrait-flipped` → `swaymsg output DSI-1 transform …`),
so a tiny client is enough: [`sensors/orbit-autorotate.mjs`](sensors/orbit-autorotate.mjs).

* Finds the accelerometer (`ORBIT_ACCEL_NAME` or the first IIO device named `*accel*`), applies
  `in_accel_mount_matrix`, reads `*_raw` by polling or the IIO buffer (`/dev/iio:deviceN`,
  non-blocking, newest sample), decides every 250 ms; a new orientation must hold 700 ms; ignores
  "lying flat" (|z| > 0.85 g) and the diagonal; honours a lock file `/run/orbit/rotation-lock`.
* Calibration: `ORBIT_ROTATE_DEBUG=1`, hold the tablet in each of the four positions, set
  `ORBIT_ROTATE_MAP` (default `y+:portrait,y-:portrait-flipped,x+:landscape,x-:landscape-flipped`).
* OpenRC service (`/etc/init.d/orbit-autorotate`):
  ```sh
  #!/sbin/openrc-run
  description="Orbit OS auto-rotate"
  command=/usr/bin/node
  command_args=/opt/orbit/device/orbit-autorotate.mjs
  command_background=true
  pidfile=/run/orbit-autorotate.pid
  output_log=/var/log/orbit/autorotate.log
  error_log=/var/log/orbit/autorotate.log
  depend() { need orbit-device; }
  ```
* Device service follow-ups: a rotation-lock toggle for the shell (`POST /rotate/lock {on}` creating or
  removing `/run/orbit/rotation-lock`), and in `/rotate` also call
  `orbit-audio-route orientation <o>` so the speaker stereo image follows the screen (AUDIO.md §6).
* Touch follows automatically (`input type:touch map_to_output DSI-1` in `sway.conf`).

## 6. Test checklist

- [ ] `dumpsys sensorservice` on Android: part names recorded here
- [ ] patch 0002: `evtest` shows "Hall holder" and the SX9310 IIO device appears; SAR value changes on touch
- [ ] plan A: `qcom-smgr-accel` present, |g| ≈ 9.8, values change with tilt
- [ ] `orbit-autorotate` debug mode: four orientations map correctly; flat on the table does not flip
- [ ] rotation lock file stops rotation; touch input follows the rotation
- [ ] (later) light channel → auto-brightness through `/brightness`
