# Audio on the TB-8704 (mainline 7.1.3, msm8953-mainline)

Status: research + patches, **not yet tested on our tablet**. Priority 1.

## TL;DR

* **Why there is no sound card today:** three things are missing, all fixable without new drivers.
  1. `&sound_card`, `&lpass` (the ADSP) and `&wcd_codec` are `status = "disabled"` in
     `msm8953.dtsi` / `pm8953.dtsi`; our DTS never enables them.
  2. `no-unused-drivers.config` (merged after `msm8953.config` in `build.sh`) contains
     `# CONFIG_SND_SOC_APQ8016_SBC is not set`. `apq8016_sbc.c` is the machine (card) driver for
     `qcom,msm8953-qdsp6-sndcard`. `snd_soc_msm8916_digital` loads, but nothing creates a card.
  3. No ADSP firmware name (`adsp.mdt` is already copied by `tools/build-rootfs.sh` into
     `/lib/firmware/qcom/msm8953/lenovo/tb8704/`, but `&lpass` has no `firmware-name`).
* **Speakers:** two **Awinic AW87318** amplifiers fed from the PM8953 **headphone** outputs,
  enabled by **GPIO 134 (left) and GPIO 6 (right)**, mode 5 (five pulses). Mainline drives
  this with the existing `awinic,aw8738` driver. There is no I2S smart amp, no TFA98xx, no WSA.
* **Patch to try first:** [`patches/0001-dts-audio.patch`](patches/0001-dts-audio.patch) +
  [`kernel/audio.config`](kernel/audio.config) appended to `lenovo-tb8704.config` + the UCM files in
  [`audio/ucm2/`](audio/ucm2/). Then `aplay -l` must show `lenovo-tb8704`.
* **Confidence:** high for "card appears + speakers play" (the same routing was verified by
  listening tests on a TB-8704**F** by an independent mainline port, see Evidence 4); medium for
  headset detection and the second microphone (not verified anywhere).

## 1. How MSM8953 audio works upstream

```
 ALSA PCM (hw:0,0 / hw:0,1)          ┌──────────── ADSP (Hexagon, firmware adsp.mdt) ───────────┐
   MultiMedia1..4 (q6asm-dais) ──► q6asm ─► q6adm routing ─► q6afe PRIMARY_MI2S_RX  ──┐        │
   MultiMedia2 capture        ◄── q6asm ◄─ q6adm         ◄─ q6afe TERTIARY_MI2S_TX ◄┐│        │
                                     └──────────── APR over SMD (rpmsg) ─────────────┼┼────────┘
                                                                                     ││ internal
 LPASS digital codec  codec@c0f0000 "qcom,msm8916-wcd-digital-codec" (RX1-3 / TX1-2) ◄┘│ MI2S
      │ PDM (GPIO 67-74, cdc_pdm_* pinctrl)                                           │
 PM8953 analog codec  pmic@1 0xf000 "qcom,pm8916-wcd-analog-codec" (SPMI)            ◄┘
      HPH_L/HPH_R ─► 3.5 mm jack  and  ─► 2x AW87318 ─► stereo speakers   (TB-8704)
      EAR, SPK (mono class-D), LINEOUT  (unused on TB-8704)
      AMIC1 main mic, AMIC2 headset mic, AMIC3 secondary mic, MBHC jack detection
```

* On MSM8916/APQ8016 mainline can also run the LPASS **without** the DSP (`qcom,apq8016-sbc-sndcard`
  + `lpass-apq8016` CPU DAIs). **For MSM8953 there is only the DSP path**: the dtsi describes the
  card as `qcom,msm8953-qdsp6-sndcard` with q6asm front ends and q6afe back ends, and every
  msm8953/sdm450/sdm632 device in the tree uses it. So the ADSP must boot (firmware from our own
  `modem.img`), but no Qualcomm userspace (no ACDB, no `audiod`) is needed.
* Machine driver: `sound/soc/qcom/apq8016_sbc.c` (`msm8953_qdsp6_add_ops`, bit-clock from the
  q6afe clock controller). It parses `model`, `widgets`, `audio-routing`, `pin-switches`,
  `aux-devs` (`sound/soc/qcom/common.c`) and creates the "Headset Jack" (pins
  "Headphone Jack" / "Mic Jack", buttons → PLAYPAUSE/VOICECOMMAND/VOLUMEUP/VOLUMEDOWN).
* Codecs: `sound/soc/codecs/msm8916-wcd-digital.c` and `msm8916-wcd-analog.c` (the PM8953 codec is
  register-compatible with PM8916's and uses the same compatible).
* Speaker amplifier: `sound/soc/codecs/aw8738.c`, a DAPM aux device: after the source powers up
  (`POST_PMU`) it sends `awinic,mode` pulses on its GPIO; before power-down it pulls the GPIO low.

### Devices with working audio on this stack

| Device (msm8953-mainline DTS) | Speaker path | UCM (msm8953-mainline/alsa-ucm-conf) |
|---|---|---|
| Motorola G5 Plus `msm8953-motorola-potter` | PM8953 SPK class-D | `Motorola/potter` |
| Xiaomi Redmi Note 4 `msm8953-xiaomi-mido` | LINEOUT → **AW87318 via `awinic,aw8738`, mode 5** | `Xiaomi/mido` |
| Xiaomi Mi A2 Lite `daisy`, Mi A1 `tissot` | MAX98927 smart amp on QUIN MI2S (+ analog HP amp on tissot) | `Xiaomi/daisy`, conf.d `xiaomi-tissot` |
| Xiaomi vince, markw, ysl, oxygen, rosy, onclite | various (internal SPK / amps) | `Xiaomi/*`, `conf.d/*` |
| Fairphone 3 `sdm632-fairphone-fp3` | AW8898 on QUIN MI2S | `Fairphone/fp3` |
| ASUS ZE520KL/ZE552KL, Huawei milan, vsmart casuarina | internal / amps | `conf.d/*` |
| Lenovo TB-8704**F** (SnisLab, 6.12 out of tree) | **HPH_L/R → 2x AW87318 via aw8738, mode 5** | `Lenovo/tb8704f` (their repo) |

postmarketOS ships the UCM through `soc-qcom-msm8953-ucm` (pmaports `device/community/soc-qcom-msm8953/APKBUILD`
pins a commit of https://github.com/msm8953-mainline/alsa-ucm-conf). Alpine's own `alsa-ucm-conf` does not
contain these msm8953 profiles, so we install ours from this directory.

## 2. Evidence for the TB-8704 audio hardware

1. **Downstream DT** (`lenovo-devs/android_kernel_lenovo_msm8953`, branch `lineage-17.1`, commit
   `331772c6`, the LineageOS 17/18 kernel for TB-8704/TB-X704):
   [`arch/arm/boot/dts/qcom/tb8704/tb8704-msm8953-audio-mtp.dtsi`](https://github.com/lenovo-devs/android_kernel_lenovo_msm8953/blob/lineage-17.1/arch/arm/boot/dts/qcom/tb8704/tb8704-msm8953-audio-mtp.dtsi):
   `qcom,spk_ext_pa_l = <&tlmm 0x86 0x0>` (GPIO **134**), `qcom,spk_ext_pa_r = <&tlmm 0x6 0x0>` (GPIO **6**),
   `qcom,msm-micbias1-ext-cap; qcom,msm-micbias2-ext-cap; qcom,msm-mbhc-hphl-swh = <1>; qcom,msm-mbhc-gnd-swh = <1>`,
   `qcom,cdc-us-euro-gpios = <&tlmm 9 0>`, `&ext_codec`/all `wsa881x` **disabled** (no WCD9335, no WSA).
   Audio routing: `MIC BIAS External → Handset Mic (AMIC1)`, `MIC BIAS External2 → Headset Mic (AMIC2)`.
2. **Downstream driver** `sound/soc/msm/msm8952.c` `msm8x16_spk_ext_pa_ctrl()`:
   `#if defined(CONFIG_MACH_LENOVO_TB8804) || defined(CONFIG_MACH_LENOVO_TB8704)  //Use mode 5 for 3590`
   (low ≥ 1 ms, then 5 rising edges at 2 µs, then high); `sound/soc/codecs/msm8x16-wcd.c`
   `msm8x16_rec_ext_pa_ctrl()`: "**AW87318** is two-in-one IC for speaker & receiver" for TB8704
   (receiver = mode 8, unused on a tablet). Button thresholds for `CONFIG_MACH_LENOVO_TB8704`:
   75/200/450/500/500 mV. `arch/arm64/configs/lineageos_tb8704_defconfig`: `CONFIG_SPEAKER_EXT_PA=y`,
   `CONFIG_SPEAKER_EXT_PA_AW8738=y`, `CONFIG_RECEIVER_EXT_PA=y`.
3. **Android mixer paths** (`LineageOS/android_device_lenovo_TB8704`, `configs/audio/mixer_paths_mtp.xml`):
   `speaker` = `RX1 MIX1 INP1=RX1, RX2 MIX1 INP1=RX2, RDAC2 MUX=RX2, HPHL=Switch, HPHR=Switch,
   Ext Spk Switch=On, RX1/RX2 Digital Volume=72`; `headphones` = the same without `Ext Spk Switch`,
   volume 77; `speaker-only-left/right` exist (so the two amps really are L and R);
   `handset-mic`/`speaker-mic` = adc1 (`ADC1 Volume 6, DEC1 MUX ADC1`), `headset-mic` = adc2,
   `handset-secondary-mic` = adc3 (`ADC2 MUX INP3`).
4. **Independent mainline port of the same tablet (TB-8704F)**: SnisLab
   [`linux_lenovo_TB8704`](https://github.com/SnisLab/linux_lenovo_TB8704/blob/tb8704f/6.12.y/arch/arm64/boot/dts/qcom/apq8053-lenovo-tb8704f.dts)
   (6.12) uses exactly this design (2x `awinic,aw8738` mode 5 on GPIO 134/6, routed from HPH_L/HPH_R,
   `widgets`/`pin-switches` "Speaker"); their UCM
   [`tb8704f-build/ucm2/Lenovo/tb8704f/HiFi.conf`](https://github.com/SnisLab/tb8704f-build/blob/main/ucm2/Lenovo/tb8704f/HiFi.conf)
   says "Values verified by listening tests (t073-t078)"; their Android-16 tree reports "audio out/in
   works". Their findings we reuse: jack interrupts only fire with `*-jack-type-normally-open`;
   "speaker click on power-off / mic click on start"; two simultaneous streams on PRI_MI2S_RX
   (MultiMedia1 + MultiMedia3) break q6adm (`Failed to close copp`) → let PipeWire use one PCM.
   They also added an optional `awinic,enable-delay-ms` to aw8738 against pops (commit
   `f3687c82f4b52bcc454376c17f2a3b779f35ec63`, applies cleanly on 7.1.3, optional).

### What to extract from Android to confirm (before flashing anything)

LineageOS 18.1 on the tablet is a `userdebug` build, so `adb root` works (Settings → System →
Developer options → *Rooted debugging*). Live checks are better than the image backups:

```sh
adb root && adb shell
cat /proc/asound/cards                       # downstream card name (msm8953-snd-card-mtp …)
grep -iE 'spk_ext_pa|aw87|ext_pa' /sys/kernel/debug/gpio   # GPIO 6 / 134 requested as spk_ext_pa_*
cat /sys/kernel/debug/gpio | grep -E 'gpio(6|134|9)\b'     # watch them go high while playing:
tinyplay /sdcard/test.wav &  ; cat /sys/kernel/debug/gpio | grep -E 'gpio(6|134)\b'
dmesg | grep -iE 'spk_ext_pa|msm8x16|wcd|mbhc'
cat /vendor/etc/mixer_paths_mtp.xml | sed -n '/path name="speaker"/,/<\/path>/p'
getprop | grep -iE 'audio|dolby|dax'          # Dolby Atmos (DAX) tuning in use on stock
```

From the backups (on the Mac, read-only):

```sh
mkdir sys && sudo mount -o ro,loop,noload system.img sys      # or: debugfs -R 'dump …' system.img
cp sys/system/vendor/etc/mixer_paths_mtp.xml sys/system/vendor/etc/audio_platform_info.xml .
ls sys/system/vendor/etc/acdbdata/MTP/          # ACDB = Qualcomm DSP tuning, not usable by mainline
ls sys/system/vendor/etc/dolby* sys/system/etc/dolby* 2>/dev/null   # Dolby tuning files: curves are a hint for our EQ
mcopy -i modem.img '::/image/adsp.*' .          # ADSP firmware (build-rootfs.sh already does this)
dtc -I dtb -O dts <(python3 extract-dtb.py boot.img) | grep -n -A3 'spk_ext_pa\|us-euro\|mbhc'
```

(`extract-dtb` from https://github.com/PabloCastellano/extract-dtb splits the appended DTBs of a
`boot.img`; pick the one with `qcom,board-id = <0x08 0x00>` and msm-id 293.)

## 3. The patch

* DTS: [`patches/0001-dts-audio.patch`](patches/0001-dts-audio.patch) (applies to the current
  `msm8953-lenovo-tb8704.dts`, compiled against msm8953-mainline 7.1.3 `7213855948c7`):
  * `speaker_amp_l` / `speaker_amp_r`: `awinic,aw8738`, `mode-gpios` GPIO 134 / GPIO 6, `awinic,mode = <5>`,
    `sound-name-prefix` "Speaker Amp L/R", pinctrl `output-low`.
  * `&lpass { firmware-name = "qcom/msm8953/lenovo/tb8704/adsp.mdt"; status = "okay"; }`
  * `&sound_card`: `model = "lenovo-tb8704"`, `aux-devs`, `widgets = "Speaker", "Speaker"`,
    `pin-switches = "Speaker", "Headphone Jack", "Mic Jack"` (the property replaces the card's own
    pin-switch controls, so the jack pins are listed again), routes HPH_L/R → both amps → "Speaker"
    and HPH_L/R → "Headphone Jack", PDM pinctrl `cdc_pdm_lines*`.
  * `&wcd_codec`: supplies L5 / S4 / L13 (as potter/xiaomi), both micbias ext caps, both jack switches
    normally open, thresholds 75/200/450/500/500.
* Kernel config: append [`kernel/audio.config`](kernel/audio.config) to `lenovo-tb8704.config`
  (it must come after `no-unused-drivers.config`, which it does).
* Firmware: nothing new; `adsp.mdt` + `adsp.b00…b13` are copied from `modem.img` already. The
  ADSP and the q6 drivers are modules, so they load from the rootfs (no initramfs firmware issue).
* UCM: copy [`audio/ucm2`](audio/ucm2/) to `/usr/share/alsa/ucm2/` in `tools/build-rootfs.sh`
  (card name `lenovo-tb8704` → `conf.d/lenovo-tb8704/lenovo-tb8704.conf`). Validated with
  alsa-project `alsa-tests/python/ucm-validator2` (no errors).

Not in mainline and not needed: US/Euro headset switch (GPIO 9), earpiece (TB-8704 has none),
Qualcomm ACDB/DSP effects (Dolby on stock — replaced by the PipeWire chain below).

## 4. Bring-up and test plan

Build with the patch + config, boot the full OS, then over SSH:

```sh
# 1. ADSP up?
cat /sys/class/remoteproc/*/name /sys/class/remoteproc/*/state     # adsp … running
dmesg | grep -iE 'remoteproc|adsp|apr|q6|wcd|asoc|aw8738|snd'
#    "remoteproc remoteprocN: remote processor c200000.remoteproc is now up"
#    missing firmware → check /lib/firmware/qcom/msm8953/lenovo/tb8704/adsp.mdt
# 2. card
aplay -l                     # card 0: lenovotb8704 [lenovo-tb8704], device 0 MultiMedia1 …
arecord -l                   # device 1 MultiMedia2
cat /proc/asound/cards
# 3. raw ALSA, no PipeWire running (stop it first). Route exactly like the UCM does:
C=lenovotb8704
amixer -c $C cset name='PRI_MI2S_RX Audio Mixer MultiMedia1' 1
amixer -c $C cset name='RX1 MIX1 INP1' RX1
amixer -c $C cset name='RX2 MIX1 INP1' RX2
amixer -c $C cset name='RDAC2 MUX' RX2
amixer -c $C cset name='HPHL' Switch
amixer -c $C cset name='HPHR' Switch
amixer -c $C cset name='RX1 Digital Volume' 72
amixer -c $C cset name='RX2 Digital Volume' 72
amixer -c $C cset name='Speaker Switch' on
speaker-test -D plughw:$C,0 -c 2 -r 48000 -t sine -f 440 -s 1   # left only (-s 2: right only)
#    (-t wav speaks "Front Left/Right" if alsa-utils' sound files are installed)
#    note which physical speaker says "left" in Orbit's landscape (needed for the tuning chain)
cat /sys/kernel/debug/gpio | grep -E 'gpio(6|134)'          # both "out hi" while playing
# 4. UCM
alsaucm -c $C list _verbs ; alsaucm -c $C set _verb HiFi set _enadev Speaker
speaker-test -D plughw:$C,0 -c 2 -t sine -l 1
# 5. microphone
amixer -c $C cset name='MultiMedia2 Mixer TERT_MI2S_TX' 1
amixer -c $C cset name='DEC1 MUX' ADC1 ; amixer -c $C cset name='CIC1 MUX' AMIC
arecord -D plughw:$C,1 -f S16_LE -r 48000 -c 1 -d 5 /tmp/mic.wav && aplay -D plughw:$C,0 /tmp/mic.wav
#    then the same with ADC2 MUX INP3 (second mic) — silence means it is not fitted
# 6. headphones: plug in, watch
evtest   # "… Headset Jack": SW_HEADPHONE_INSERT 1 ; amixer -c $C cget iface=CARD,name='Headphone Jack'
```

| Symptom | Likely cause / next step |
|---|---|
| no card, `apq8016-sbc` not loaded | `CONFIG_SND_SOC_APQ8016_SBC` still off: check `/proc/config.gz` |
| `deferred probe` on sound-card | ADSP not running (firmware), or q6afe clocks; `cat /sys/kernel/debug/devices_deferred` |
| card, silence, GPIO 6/134 stay low | "Speaker Switch" off or DAPM path incomplete: `cat /sys/kernel/debug/asoc/*/dapm/*Speaker*` |
| GPIOs high, silence | amp mode/timing: try `awinic,mode = <1>` (plain enable) and 2, 3; check HPH PA in DAPM |
| loud pop on every start | WirePlumber suspend (see below) or add `awinic,enable-delay-ms` patch |
| distortion at high volume | lower `RX1/RX2 Digital Volume` (72 → 68); never above 84 (0 dB) |
| one speaker only | swap GPIO lines or one AW87318 not in mode 5; test each with `speaker-test -s 1/2` |

## 5. PipeWire + WirePlumber on Alpine (OpenRC, sway)

```sh
apk add pipewire pipewire-alsa pipewire-pulse wireplumber pipewire-tools pipewire-spa-tools \
        pipewire-filter-graph pipewire-filter-graph-builtin pipewire-filter-graph-lv2 \
        x42-plugins alsa-utils alsa-ucm-conf rtkit
# (alsa-ucm-conf provides the generic UCM includes; our two files go next to it)
```

* Start in the user session, not as system services. In `/etc/orbit/sway.conf`:
  ```
  exec /usr/libexec/pipewire-launcher        # starts pipewire, wireplumber, pipewire-pulse
  exec /usr/local/bin/orbit-audio-route watch
  ```
  If `pipewire-launcher` is missing in the installed version, use
  `exec sh -c 'pipewire & sleep 1; wireplumber & pipewire-pulse &'`.
  `orbit-session` already exports `XDG_RUNTIME_DIR=/run/orbit-xdg` and runs sway under
  `dbus-run-session`; user `orbit` is in group `audio` (`build-rootfs.sh`), which gives `/dev/snd` access
  without logind.
* WirePlumber rule [`audio/pipewire/wireplumber.conf.d/51-orbit-tb8704-alsa.conf`](audio/pipewire/wireplumber.conf.d/51-orbit-tb8704-alsa.conf):
  48 kHz only (q6 back end runs at 48 k), period 1024, and **no suspend** — every resume powers HPH
  and re-pulses both AW87318, which pops. Raise `session.suspend-timeout-seconds` later if the idle
  drain matters (measure with the fuel gauge).
* Check: `wpctl status` shows *Speakers (Orbit tuning)* as default sink and the ALSA sink with ports
  Speaker/Headphones; `pw-play some.wav` (or `speaker-test -D pipewire -c 2 -t sine -l 1`).
* **Device service:** `POST /volume` calls `amixer sset Master` — this card has no `Master`. Replace by
  the default PipeWire sink (orbit-device runs as root; root can reach the session socket):
  ```js
  const r = await run('wpctl', ['set-volume', '-l', '1.0', '@DEFAULT_AUDIO_SINK@', `${pct}%`],
                      { env: { XDG_RUNTIME_DIR: XDG } });
  ```
  and add `GET /volume` from `wpctl get-volume @DEFAULT_AUDIO_SINK@` for the shell slider.

## 6. Speaker tuning chain ("Dolby-like" replacement)

Stock Android ran Dolby Atmos (DAX) on these speakers. Mainline has no DSP effects, so the
processing moves to PipeWire: [`audio/pipewire/pipewire.conf.d/60-orbit-speaker-tuning.conf`](audio/pipewire/pipewire.conf.d/60-orbit-speaker-tuning.conf)
creates a virtual sink "Speakers (Orbit tuning)" that becomes the default and feeds the ALSA sink.

| Stage | Node | Start value | Why |
|---|---|---|---|
| 1 | 2x `bq_highpass` (= 24 dB/oct) | 160 Hz, Q 0.707 | micro speakers (≈1 W, F0 ≈ 500-800 Hz) cannot move air below ~200 Hz; removing it frees headroom and stops buzzing |
| 2 | `bq_peaking` "body" | 320 Hz, +4 dB, Q 0.9 | the lowest region they can reproduce: perceived "bass"/fullness |
| 3 | `bq_peaking` "box" | 900 Hz, -2 dB, Q 1.4 | typical small-enclosure honk |
| 4 | `bq_peaking` "harsh" | 3.5 kHz, -1.5 dB, Q 2.0 | tablet speakers are peaky here; fatigue at volume |
| 5 | `bq_highshelf` "air" | 8 kHz, +4 dB | micro speakers roll off above ~10 kHz |
| 6 | 2x `mixer` "width" | L' = 1.25 L − 0.25 R | gentle widening (w = 0.25) for speakers ~18 cm apart; swap/mono on rotation |
| 7 | x42 `dpl#stereo` limiter | +3 dB make-up, ceiling −1 dBFS, release 80 ms | loudness without clipping (the "volume maximizer" part of Dolby); also catches EQ boosts |

The graph runs in float, so boosts before the limiter cannot clip; the limiter sets the ceiling.
Without `x42-plugins` use the fallback described in `61-…-nolimiter.conf.disabled` (preamp −6 dB, quieter).
Optional, later: EBU R128 leveling (`ebur128` + `lufs2gain` nodes, package `pipewire-filter-graph-ebur128`,
example `src/daemon/filter-chain/35-ebur128.conf` in PipeWire) as a "night mode" / volume leveler, and a
psychoacoustic bass enhancer (Calf "BassEnhancer" LV2, check port symbols with `lv2info` first).

**Headphones and rotation:** UCM gives one ALSA sink with two ports (Speaker/Headphones on the same
PCM), so the chain would also colour headphones. [`audio/orbit-audio-route.sh`](audio/orbit-audio-route.sh)
watches the jack (`alsactl monitor`) and switches the chain between the *speaker* preset and *flat*
(`pw-cli set-param … Props`), live, no glitch. It also sets the stereo image per screen orientation:
`landscape` = widened, `landscape-flipped` = left/right swapped, `portrait*` = mono (the speakers are
then top/bottom). Hook: call `orbit-audio-route orientation <o>` from the device service's `/rotate`
(as user orbit, or as root with `XDG_RUNTIME_DIR=/run/orbit-xdg`).

### How to tune by ear (30 minutes, tablet in its normal landscape position, arm's length)

1. Start flat: `orbit-audio-route preset flat`, PipeWire volume 70 %, `RX Digital 72`. Play 3 reference
   tracks you know well (one acoustic/vocal, one bass-heavy pop, one spoken word/podcast).
2. **Ceiling first:** raise PipeWire volume to 100 %. If it distorts/rattles on the bass track with
   flat EQ, lower `RX1/RX2 Digital Volume` in the UCM (72 → 68) until it does not. This is the
   hardware limit; never tune past it.
3. **High-pass:** `preset speaker`, then sweep `hp1*/hp2*:Freq` 120 → 250 Hz on the bass track
   (`pw-cli set-param $id Props '{ params = [ "hp1L:Freq" 200 "hp2L:Freq" 200 "hp1R:Freq" 200 "hp2R:Freq" 200 ] }'`).
   Take the lowest value where the speakers stop buzzing at full volume.
4. **Body:** move `body*:Freq` 250-450 Hz with +6 dB to find where it sounds fullest without
   "boom"/rattle, then settle the gain at +3…+5 dB.
5. **Box/harsh:** with the vocal track, sweep a narrow (+6 dB, Q 3) peak from 600 Hz to 5 kHz; where
   it sounds worst is the resonance — put the cut there (−2…−4 dB, Q 1.5-3).
6. **Air:** shelf +2…+5 dB at 7-10 kHz until cymbals and "s" are clear, not hissy.
7. **Width:** `ORBIT_AUDIO_WIDTH` 0 → 0.4; stop when centre vocals start to sound hollow (usually 0.2-0.3).
8. **Loudness:** raise `limiter:gain` (0 → 6 dB) until the podcast is as loud as needed; above ~6 dB
   music starts to pump. Keep `threshold` at −1.
9. Write the final values into `60-orbit-speaker-tuning.conf` and the `speaker` preset of
   `orbit-audio-route.sh`.

Optional objective check: a phone RTA app (pink noise from `pw-play`, phone 30 cm in front) shows the
response; aim for a smooth curve from the high-pass upward, small treble lift. EasyEffects
(`apk add easyeffects`) is a GUI with the same building blocks for interactive tuning, but it is
heavy for 2.8 GB RAM; use it once, then copy values.

## 7. Risks and open points

* AW87318 mode 5 timing: mainline pulses at 2 µs like downstream but has no explicit 1 ms low before
  the train; DAPM power-down → power-up gaps are always longer. If an amp stays silent, try the
  enable-delay patch or another mode.
* Jack detection on this board is unverified anywhere (SnisLab: "headphones not tested").
* Second microphone (AMIC3/INP3) may not be populated.
* Speaker click on shutdown (seen on TB-8704F) — cosmetic.
* Do not run two PCM streams into PRI_MI2S_RX at once (MultiMedia1+3): PipeWire with one sink avoids it.
