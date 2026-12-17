# Notification LED (PMI8950) on the TB-8704

Status: DTS patch + helper script, untested. Priority 6.

## TL;DR

* Downstream wires three independent LED channels, all on the PMI8950:
  * **green** = MPP2 as a constant-current sink, switched on/off (no PWM);
  * **blue** = MPP4 as a current sink whose enable comes from **DTEST2**, driven by the PMI8950
    **PWM/LPG channel** (`pwm@b000`) → dimmable/breathing;
  * **red** = the charger's **CHG_LED** pin (smbcharger, software-controlled).
* Mainline 7.1.3 has a driver for each piece: `pinctrl-spmi-mpp` (function `sink`, `qcom,dtest`,
  `drive-strength` = sink current), `leds-qcom-lpg` (compatible `qcom,pmi8950-pwm`, `qcom,dtest`
  routing, LED child nodes), `leds-gpio` for the on/off sink, and msm8953-mainline's `leds-atc` (the
  `atc_leds` node at `0x1243` already in `pmi8950.dtsi`, as used by motorola-potter).
* **Patch to try first:** [`patches/0003-dts-led.patch`](patches/0003-dts-led.patch) +
  [`kernel/led.config`](kernel/led.config) (no-unused-drivers turns `PWM` and `LEDS_GPIO` off).
  Result: `/sys/class/leds/{green:status,blue:status,red:charging}`.
* **Confidence:** medium. The register-level mapping matches downstream exactly (below), but whether the
  LED is physically fitted is not certain: the stock DT and the LineageOS overlay
  (`config_intrusiveNotificationLed`) say yes, while the TB-8704F mainline port notes "no LED on this
  tablet" (they may simply not have tried). Check on Android first.

## 1. Evidence (downstream `lenovo-devs/android_kernel_lenovo_msm8953`, `tb8704/tb8704-msm-pmi8950.dtsi`)

```dts
qcom,leds@a100 {                     /* PMI8950 MPP2 */
    qcom,led_mpp_2 { linux,name = "green"; qcom,mode = "manual"; qcom,mode-ctrl = <0x61>;
                     qcom,source-sel = <1>; qcom,current-setting = <0x14>; qcom,max-current = <40>; };
};
qcom,leds@a300 {                     /* PMI8950 MPP4 */
    qcom,led_mpp_4 { linux,name = "blue"; qcom,mode = "pwm"; pwms = <&pmi8950_pwm 0 0>;
                     qcom,mode-ctrl = <0x60>; qcom,source-sel = <0xa>; qcom,current-setting = <0x14>; };
};
pmi8950_pwm: pwm@b000 { qcom,dtest-line = <2>; qcom,dtest-output = <2>; … };
```
and `tb8704-msm8953-mtp.dts`: `&pmi8950_charger { qcom,chg-led-sw-controls; qcom,chg-led-support; }`.

Decoding against mainline:

| Downstream | Register meaning (`leds-qpnp.c` / `pwm-qpnp.c`) | Mainline equivalent |
|---|---|---|
| MPP2 mode-ctrl 0x61 | MODE_CTL: mode 6 = current sink, selector 0 = normal, bit 0 = enable | `function = "sink"`; `gpio-leds` toggles bit 0 |
| MPP4 mode-ctrl 0x60 + source-sel 0xa | MODE_CTL 0x6A: current sink, selector 5 = **DTEST2** | `function = "sink"; qcom,dtest = <2>;` (`pinctrl-spmi-mpp`: selector = 4 + dtest − 1) |
| current-setting 0x14 | 20 mA → SINK_CTL = 20/5 − 1 = 3 | `drive-strength = <3>` (raw SINK_CTL, 5 mA steps); patch starts at `<1>` = 10 mA |
| pwm dtest-line 2, dtest-output 2 | writes 2 to LPG DTEST2 (`0xe2 + line − 1` incl. the 0x40 offset) | `qcom,dtest = <2 2>` on `&pmi8950_pwm` (`leds-qcom-lpg.c`, `PWM_DTEST_REG`) |
| chg-led-sw-controls | CHG_LED driven by software | `&atc_leds` (`leds-atc.c`, reg 0x1243, values 0…3) |

Mainline precedent for the MPP-sink-via-DTEST trick: `apq8096-db820c.dtsi`
(`pmi8994_mpp2_userled4`: `function = "sink"; qcom,dtest = <4>;` + `&pmi8994_lpg { qcom,dtest = … <4 1>; }`).

### Check on Android first

```sh
adb root && adb shell
ls /sys/class/leds/                      # red green blue (+ lcd-backlight, …)
echo 255 > /sys/class/leds/green/brightness ; sleep 2 ; echo 0 > /sys/class/leds/green/brightness
echo 255 > /sys/class/leds/blue/brightness  ; sleep 2 ; echo 0 > /sys/class/leds/blue/brightness
echo 255 > /sys/class/leds/red/brightness   ; sleep 2 ; echo 0 > /sys/class/leds/red/brightness
```
Note which colour lights where (one RGB package or separate LEDs) and how bright 20 mA is.

## 2. Patch and config

* [`patches/0003-dts-led.patch`](patches/0003-dts-led.patch) (on top of 0001/0002):
  `#include <dt-bindings/leds/common.h>`; `gpio-leds` node with `green:status` on
  `<&pmi8950_mpps 2 GPIO_ACTIVE_HIGH>` (pinctrl `mpp2` sink, 10 mA); `&pmi8950_mpps` state for `mpp4`
  (sink, `qcom,dtest = <2>`, 10 mA); `&pmi8950_pwm` enabled with `qcom,dtest = <2 2>` and `led@1`
  (`blue:status`); `&atc_leds` enabled with label `red:charging`.
* [`kernel/led.config`](kernel/led.config): `PWM`, `LEDS_GPIO`, `LEDS_QCOM_LPG`, `LEDS_ATC`, timer and
  pattern triggers, `LEDS_TRIGGERS` (power-supply triggers).

## 3. Userspace

[`led/orbit-led.sh`](led/orbit-led.sh): `orbit-led.sh blue breathe` (pattern trigger, software ramp),
`orbit-led.sh green blink` (timer trigger), `orbit-led.sh charging` (red follows the power-supply trigger
`<battery>-charging-or-full`), `orbit-led.sh off`, `orbit-led.sh list`.

Device-service sketch (root, same auth as the other endpoints):

```js
case '/led': {           // {color: 'red'|'green'|'blue'|'off', mode: 'on'|'blink'|'breathe'|'off'}
	const color = String(body.color), mode = String(body.mode || 'on');
	if (!/^(red|green|blue|off)$/.test(color) || !/^(on|off|blink|breathe)$/.test(mode))
		return send(res, 400, { error: 'bad color/mode' }, origin);
	const r = await run('/usr/local/bin/orbit-led', color === 'off' ? ['off'] : [color, mode]);
	return send(res, r.ok ? 200 : 500, { ok: r.ok }, origin);
}
```

Suggested policy for Orbit: red = charging (kernel trigger, no daemon), blue breathing = unread
WhatsApp/hub notification while the screen is off, green steady = fully charged (switch from the
`…-full` trigger), everything off while the screen is on.

## 4. Test checklist

- [ ] `ls /sys/class/leds` shows `green:status`, `blue:status`, `red:charging`
- [ ] each colour on/off; note brightness at 10 mA (`drive-strength = <1>`), raise to `<3>` if too dim
- [ ] blue `brightness` 1…255 dims (PWM works); `orbit-led.sh blue breathe`
- [ ] red: try values 1/2/3 in `brightness` (ATC modes) and the `*-charging-or-full` trigger while plugging/unplugging
- [ ] LEDs stay off across suspend/resume and after `poweroff`
