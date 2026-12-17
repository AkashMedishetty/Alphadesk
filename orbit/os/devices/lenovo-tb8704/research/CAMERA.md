# Cameras on the TB-8704

Status: research + draft DTS patch, untested. Priority 7 (last).

## TL;DR

* **Rear:** Sony **IMX219** 8 MP (module Qtech FX219BH or OFilm L219A00; **second source: OmniVision
  OV8856**, OFilm module) with a **Dongwoon DW9718S** focus motor. **Front:** OmniVision **OV5695**
  5 MP (Qtech F5695AK or CCBFL05006). All have mainline drivers (`imx219`, `ov8856`, `ov5695`,
  `dw9719` with `dongwoon,dw9718s`), and msm8953 CAMSS + CCI are supported in msm8953-mainline 7.1.3.
* What you get: **raw Bayer frames only** (no Qualcomm ISP in mainline); colour processing comes from
  **libcamera's simple pipeline + Software ISP** (Alpine `libcamera` 0.8, `qcam`, `pipewire-spa-libcamera`).
  Realistic result: webcam-grade video/photos, basic auto-exposure/white balance, manual focus.
* **Patch to try first:** [`patches/0005-dts-camera.patch`](patches/0005-dts-camera.patch) +
  [`kernel/camera.config`](kernel/camera.config) (no-unused-drivers turns `VIDEO_OV5695` off).
* **Effort/risk:** 2-5 days of trial (lane count, link frequency, power sequence, which rear module is
  fitted); no hardware risk beyond wrong regulator voltages (patch sets them to the stock values).
  **Achievable: yes for basic use; not "Android camera" quality.** Confidence: medium.

## 1. Evidence

* LineageOS device tree `LineageOS/android_device_lenovo_TB8704` `proprietary-files.txt`:
  `libmmcamera_imx219_fx219bh.so`, `libmmcamera_imx219_l219a00.so`, `libmmcamera_ov8856.so`,
  `libmmcamera_ov5695_f5695ak.so`, `libmmcamera_ov5695_ccbfl05006.so`, `libactuator_dw9718s.so`,
  `libactuator_ov8856_dw9718s.so`, EEPROM libs `qtech_imx219_fx219bh`, `ofilm_imx219_l219a00`,
  `ofilm_ov8856`, `qtech_f5695ak`, and `etc/camera/camera_config.xml`.
* Downstream DT `tb8704/tb8704-msm8953-camera-sensor-mtp.dtsi` (lenovo-devs kernel):
  * `qcom,camera@0` "//Imx219": `qcom,mount-angle = <90>`, MCLK0 **GPIO 26**, reset **GPIO 39**,
    CAM_VIO **GPIO 130**, `cam_vdig` L23 1.2 V, `cam_vana` L22 2.8 V, MCLK 24 MHz
    (`qcom,cam-power-seq-cfg-val = <1 1 1 24000000 1>`), CSIPHY0/CSID0, CCI master 0 (base DT),
    EEPROMs at 8-bit 0x20 (IMX219) and 0x6c (OV8856).
  * `qcom,actuator@18`: CCI master 0, 8-bit 0x18 (= 7-bit 0x0c), `cam_vaf` L17 2.85 V.
  * `qcom,camera@2` "//OV5695": mount angle 270, MCLK **GPIO 27** (`clk_mclk1`), reset **GPIO 129**,
    CAM_VIO GPIO 130, CSIPHY2/CSID2, CCI master 1, EEPROM 8-bit 0x20 (= 7-bit 0x10).
  * `led_flash0` references the PMI8950 flash — check whether a rear flash LED is fitted (none expected).
* msm8953-mainline 7.1.3: `camss: camss@1b00020` (`qcom,msm8953-camss`, `camss.c` `msm8953_resources`,
  CAMSS_8x53), `cci: cci@1b0c000` (`qcom,msm8953-cci`), pinctrl `camss_mclk0/1/2_default` (GPIO 26/27/28),
  `cci0_default` (GPIO 29/30), `cci1_default` (GPIO 31/32); sensor drivers in `drivers/media/i2c/`.
  Reference DTS: `msm8953-xiaomi-mido.dts` (`&camss`/`&cci` with an S5K3L8).
* SnisLab TB-8704F DTS has the same IMX219 + OV5695 description (cameras "not done" in their status).

### What to extract from Android first

```sh
adb root && adb shell
dmesg | grep -iE 'msm_sensor_driver_probe|probe succeeded|imx219|ov8856|ov5695|dw9718'   # which rear module is fitted
cat /vendor/etc/camera/camera_config.xml      # per camera: SensorName, ActuatorName, CSIInfo LaneMask/LaneAssign, ModesSupported
logcat -b all -d | grep -iE 'mm-camera.*sensor|csid|csiphy' | head
```
`LaneMask 0x7` = 2 data lanes, `0x1F` = 4 lanes. From the backup: `debugfs -R 'dump /system/vendor/etc/camera/camera_config.xml c.xml' system.img`.

## 2. The patch (draft)

[`patches/0005-dts-camera.patch`](patches/0005-dts-camera.patch) (on top of 0001-0004, compiles):

* `cam_vio` fixed regulator (1.8 V DOVDD, GPIO 130, pinctrl), L22 fixed 2.8 V, L23 fixed 1.2 V.
* `&camss`: `vdda-supply = <&pm8953_s3>`, port 0 (CSIPHY0) → rear, port 2 (CSIPHY2) → front,
  2 data lanes each (`clock-lanes = <7>` as in mido).
* `&cci`: pinctrl for both CCI masters + MCLK0/MCLK1 pins.
* `&cci_i2c0`: `dongwoon,dw9718s` @0x0c (vdd L17), `sony,imx219` @0x10 (MCLK0 24 MHz, XCLR GPIO 39,
  VANA L22, VDIG cam_vio, VDDL L23, rotation 90, `lens-focus`), 2 lanes @ 456 MHz.
* `&cci_i2c1`: `ovti,ov5695` @0x10 (MCLK1 24 MHz `xvclk`, reset GPIO 129 active low, avdd L22,
  dovdd cam_vio, dvdd L23, rotation 270), 2 lanes @ 420 MHz.
* If `dmesg` says the rear module is the OV8856: replace the IMX219 node by `ovti,ov8856` @0x36
  (7-bit of 0x6c), supplies `avdd`/`dovdd`/`dvdd`, `clock-names = "xvclk"`, 2 or 4 lanes per
  `camera_config.xml`.

## 3. Bring-up plan

```sh
apk add v4l-utils libcamera libcamera-tools qcam pipewire-spa-libcamera
dmesg | grep -iE 'camss|cci|imx219|ov5695|dw9719'
media-ctl -p -d /dev/media0            # sensor → csiphy0 → csid0 → ispif0 → vfe0_rdi0 links present?
cam -l                                 # libcamera lists both cameras (simple pipeline, qcom-camss)
cam -c 1 --capture=5 --file=/tmp/frame#.bin
qcam                                   # live preview with Software ISP (AGC/AWB)
v4l2-ctl -d /dev/v4l-subdevN --set-ctrl focus_absolute=300   # move the DW9718S lens by hand
```

| Problem | Try |
|---|---|
| sensor probe fails (`-EREMOTEIO` chip id) | power order/timing: `cam_vio` before reset release; check MCLK pin; for the front, 7-bit address 0x36 instead of 0x10 |
| probes but no frames (CSID/VFE timeouts) | lane count (4 lanes: `data-lanes <1 2 3 4>` / `<0 1 2 3>`, IMX219 link 364 MHz), `clock-lanes`, CSIPHY settle |
| garbage/shifted image | Bayer order vs. rotation/flip controls; try `--orientation` handling in libcamera |
| works but dark/green | expected without tuning: SoftISP AGC/AWB only; add a libcamera tuning file later |

## 4. Effort, risk, use in Orbit

* 2-5 days for both cameras to stream in `qcam`; most of it is trial on lanes/frequencies.
* Quality: no lens-shading correction, basic AWB/AGC, CPU (or GPU-assisted) debayering on A53 —
  720p preview is realistic, full 8 MP stills are slow.
* Autofocus: none automatic in libcamera's simple IPA; manual focus control via the VCM works.
* Apps: `qcam`/`cam` for testing; for video calls in the browser, Chromium/Firefox use the
  xdg-desktop-portal **Camera** portal → PipeWire (`pipewire-spa-libcamera`) → libcamera.
* Verdict: worth doing after audio/sensors/Bluetooth if video calls or document photos matter.

## 5. Test checklist

- [ ] Android: rear module identified (IMX219 vs OV8856), lane masks from `camera_config.xml` noted here
- [ ] both sensors probe (chip IDs in dmesg), `media-ctl -p` shows linked pipelines
- [ ] `cam -l` lists 2 cameras; raw capture works for each
- [ ] `qcam` preview at 720p; focus moves with `focus_absolute`
- [ ] browser camera via portal/PipeWire
