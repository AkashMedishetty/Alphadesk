# External display from the TB-8704

Status: research, scripts and a DTS patch, untested. Priority 4.

The tablet has no DisplayPort alt mode and no HDMI: MSM8953 has one DSI host in use for the panel,
and the USB controller is **USB 2.0 only** (dwc3 `maximum-speed = "high-speed"`). So every option
goes through Wi-Fi or a USB 2.0 graphics adapter.

## TL;DR — recommendation

| Option | Kernel work | Needs | Quality on this tablet | Verdict |
|---|---|---|---|---|
| **A. Mirror in a browser** (wayvnc + noVNC) | none | any device with a browser on the LAN (TV, laptop) | 10-15 fps, good for slides/dashboards; optional H.264 via Venus | **do first (1 h)** |
| **B. Chromecast** (gnome-network-displays) | none | Chromecast / Google TV | 720p30 H.264, 1-2 s latency | **best wireless if a Chromecast exists** |
| C. Miracast | — | P2P Wi-Fi | **not possible with the built-in Wi-Fi** (wcn36xx has no P2P) | no |
| D. DisplayLink USB adapter | USB host mode + out-of-tree `evdi` + glibc chroot for the binary | DL-3xxx/5xxx/6xxx adapter | 1080p desktop ok, video choppy (USB 2.0 + CPU compression on A53) | later, stage 3 |
| E. DisplayLink **DL-1x5** USB 2.0 adapter | USB host mode + in-tree `udl` | old DL-165/DL-195 adapter | ≤1920x1080, low fps on full-screen changes | simplest wired path |

Patch/script to try first: [`display-out/mirror-browser.sh`](display-out/mirror-browser.sh) (option A);
for anything wired, [`patches/0004-dts-usb-role-switch.patch`](patches/0004-dts-usb-role-switch.patch) +
[`display-out/usb-host.sh`](display-out/usb-host.sh). Confidence: A high, B medium-high, USB host plan A
medium, DisplayLink medium-low (works in principle, effort and performance are the risk).

## 1. Option A — mirror in a browser (wayvnc + noVNC)

`wayvnc` 0.10 (Alpine community) captures sway outputs (wlr-screencopy) and speaks **WebSocket
itself** (`-w`), so noVNC (Alpine `novnc`) can connect directly without `websockify`.

```sh
apk add wayvnc novnc
display-out/mirror-browser.sh start      # prints http://<tablet-ip>:6080/vnc.html?host=…&port=5901…
```

* `--max-fps=15` keeps the A53 cores reasonable; `view_only=1` in the URL makes it a presentation
  mirror (remove for remote control).
* Worth testing: `wayvnc -g` enables GPU features incl. **H.264 encoding through FFmpeg
  `h264_v4l2m2m`** (wayvnc `src/buffer.c` has the v4l2m2m path) — on this tablet that is the Venus
  encoder (`/dev/video1`), which would take the compression off the CPU; noVNC decodes H.264 with
  WebCodecs in current browsers.
* Security: no auth in the draft. Before using outside a trusted LAN, add a wayvnc config with
  `enable_auth=true`, `username`, `password`, TLS key/cert (`-C`).
* Orbit integration: device-service endpoint `POST /mirror {on}` that runs the script as user `orbit`
  and returns the URL (show it as a QR code in the shell).

## 2. Option B — Chromecast (and Miracast-over-infrastructure)

`gnome-network-displays` 0.99 is in Alpine **testing**; its dependencies (protobuf-c for the CASTv2
protocol, avahi, gst-rtsp-server, libportal, libnm) show the Chromecast and MICE support is built.

```sh
apk add gnome-network-displays avahi avahi-openrc xdg-desktop-portal xdg-desktop-portal-wlr \
        gst-plugins-good gst-plugins-bad gst-plugins-ugly gst-plugin-pipewire
rc-update add avahi-daemon default
# session: export XDG_CURRENT_DESKTOP=sway (orbit-session does) so the portal picks -wlr
gnome-network-displays          # pick the Chromecast; or gnome-network-displays-daemon for D-Bus control
```

* Needs PipeWire running (screen capture goes portal → PipeWire). H.264 encoding: `x264enc`
  (CPU, use 720p) or `openh264enc`; if GND's encoder list picks up GStreamer's `v4l2h264enc` (Venus),
  the CPU load drops a lot — check with `GST_DEBUG=2`.
* Expect 1-2 s latency (Chromecast buffering): fine for slides/video, not for interaction.
* **Miracast:** a Miracast *source* needs Wi-Fi P2P. Mainline `wcn36xx` registers only
  `STATION | AP | ADHOC | MESH_POINT` (`drivers/net/wireless/ath/wcn36xx/main.c`
  `interface_modes`, `wcn36xx_add_interface()` rejects P2P) → impossible on the built-in Wi-Fi.
  GND's MICE (Miracast over the normal network) only works with Windows "Wireless Display"
  receivers. A USB Wi-Fi dongle with P2P would need host mode (section 3) — not worth it.
* DLNA/UPnP renderers expect a media URL, not a live screen; a GStreamer HLS/RTSP stream of the screen
  is possible but laggy (5-10 s). Not recommended.

## 3. Wired: USB host mode first

### How USB roles work here (mainline 7.1.3)

* Controller: **dwc3** (`usb3: usb@7000000`, `qcom,msm8953-dwc3`), `usb-role-switch`,
  default peripheral (MSM8916 uses chipidea; MSM8953 does not).
* VBUS for host mode: the **PMI8950 charger's OTG boost**. msm8953-mainline's `qcom-smbchg.c` registers
  it as regulator `otg-vbus` and — new in this tree — **drives a USB role switch itself**:
  `smbchg_detect_work()` reads the PMI8950 USB_ID pin, sets dwc3 to **host + enables OTG VBUS** when
  ID is grounded, device when VBUS comes from a host (`usb_role_switch_get(chip->dev)`, found through
  an OF graph link).
* The USB-C port is managed by a **TI TUSB422** (TCPCI) on `i2c_5` 0x20, IRQ GPIO 28; VCONN enable
  is GPIO 2, which is TrustZone-reserved (no VCONN — not needed for dongles). No mainline driver.
* Downstream, the TUSB422 driver tells the charger "host" by driving **PM8953 GPIO 8** low
  (`ti,usb-id = <&pm8953_gpios 0x8 0x0>`; `tb8704-msm8953.dtsi` configures that PMIC GPIO as a digital
  output with the comment `GPIO 8 (USB_ID)`).

### Plan A — role switch from the charger + ID line from user space (try first)

1. Apply [`patches/0004-dts-usb-role-switch.patch`](patches/0004-dts-usb-role-switch.patch):
   `otg-vbus` child + an OF-graph link `&pmi8950_smbcharger` ⇄ `&usb_dwc3_hs`.
   **Check first that the USB network gadget still works** (role now comes from smbchg: device when
   the Mac supplies VBUS). If not, revert 0004 — nothing else depends on it.
2. Kernel: [`kernel/usb-host.config`](kernel/usb-host.config) (xHCI is in dwc3 host mode; storage/HID).
3. `display-out/usb-host.sh on` holds PM8953 GPIO 8 low (`gpioset`, line 7 of the 8-line PMIC GPIO
   chip) → `cat /sys/class/usb_role/*/role` = `host`, `otg-vbus` enabled, `lsusb` lists a USB stick /
   keyboard plugged through a **USB-C → USB-A OTG adapter**. `usb-host.sh off` returns to device mode.
   If nothing happens, the line may be inverted (try `7=1`) or not the ID line — then plan B.
4. While in host mode the tablet cannot charge (no PD sink with a hub); the OTG boost supplies ~1 A.

### Plan B — real Type-C handling (TUSB422 TCPCI driver)

SnisLab's driver for this exact board, commit `fbfa43a24d6c7b34c7249396e930664338219138`
("usb: typec: tcpm: add TI TUSB422 TCPCI driver", 244 lines + binding) **applies cleanly** on
msm8953-mainline 7.1.3; their TB-8704F reports working OTG storage. Re-enable `TYPEC_TCPM`
(no-unused-drivers turns it off) and use instead of patch 0004:

```dts
&i2c_5 {
	status = "okay";

	typec@20 {
		compatible = "ti,tusb422";
		reg = <0x20>;
		interrupts-extended = <&tlmm 28 IRQ_TYPE_LEVEL_LOW>;
		pinctrl-0 = <&tusb422_int_default>;   /* gpio28, bias-pull-up */
		pinctrl-names = "default";
		vbus-supply = <&otg_vbus>;

		connector {
			compatible = "usb-c-connector";
			label = "USB-C";
			data-role = "dual";
			power-role = "dual";
			try-power-role = "sink";
			pd-disable;                     /* SnisLab: TUSB422 drops CC during PD AMS */
			typec-power-opmode = "default";

			port {
				typec_hs: endpoint {
					remote-endpoint = <&usb_dwc3_hs>;
				};
			};
		};
	};
};

&usb_dwc3_hs {
	remote-endpoint = <&typec_hs>;
};
```

SnisLab also needed `qcom,otg-command-control` in their 6.12 smbchg so the OTG boost follows the
command register instead of the ID pin (`SMBCHG_OTG_OTG_CFG` = base + 0x1f1, bits 3:2 = 0 for
command control; the 7.1.3 driver defines the register but never writes it). Port that small change
(in their `qcom-smbchg.c`) if VBUS does not come up with plan B. Plan B also makes USB-C docks and C-to-C adapters work (they need
Rp on CC from the host), which plan A cannot.

## 4. DisplayLink on arm64 Alpine (option D)

* **evdi** (GPL kernel module + LGPL `libevdi`, https://github.com/DisplayLink/evdi): build out of
  tree against our kernel in `build.sh` (`make -C $KDIR M=$EVDI/module ARCH=arm64 CROSS_COMPILE=…`);
  releases lag new kernels — for 7.1 use the `main` branch and expect small API fixes.
* **DisplayLinkManager** (closed, from "DisplayLink USB Graphics Software for Ubuntu", EULA download
  on synaptics.com): ships an `aarch64-linux-gnu` build (used on Raspberry Pi OS 64-bit) — **glibc,
  C++, libusb**. Alpine is musl: `gcompat` is not enough for a daemon of this size. Run it in a small
  **Debian arm64 chroot** (debootstrap on the Mac with Docker) with `/dev`, `/sys`, `/proc`, `/run/udev`
  bind-mounted; `libevdi.so` built inside the chroot; the `evdi` module loaded on the host; start it from
  an OpenRC service on the host (`chroot /opt/displaylink /opt/displaylink/DisplayLinkManager`).
* sway/wlroots: the adapter appears as an extra DRM device (`/dev/dri/card1`, no render node). Set
  `WLR_EVDI_RENDER_DEVICE=/dev/dri/renderD128` (wlroots variable for exactly this case) and, if
  needed, `WLR_DRM_DEVICES=/dev/dri/card0:/dev/dri/card1`; then `swaymsg output` positions it.
* Expectations: USB 2.0 (480 Mbit/s) + CPU-side compression on Cortex-A53 → fine for a static
  1920x1080 desktop or slides, poor for video. Effort 2-4 days, mostly packaging; medium risk that the
  binary blob misbehaves in the chroot.
* **Option E instead:** adapters with the old **DL-1x5** chips (DL-165/DL-195, USB 2.0 generation)
  are driven by the in-kernel `udl` DRM driver (`CONFIG_DRM_UDL`) — no blob, no chroot; appears as a
  DRM card for sway like above. Buy-able used (e.g. Plugable UGA-2K-A, StarTech USB2DVIPRO2). Same
  USB 2.0 limit; the simplest wired route once host mode works.

## 5. Test checklist

- [ ] Option A: noVNC page on a laptop shows the tablet screen; CPU load (`top`) at 15 fps; try `-g`
- [ ] Option B: GND lists the Chromecast; mirroring starts; note encoder used and latency
- [ ] Patch 0004: USB network gadget still works with the Mac (device role)
- [ ] `usb-host.sh on`: role `host`, VBUS on, USB stick visible in `lsusb`/`dmesg`; `off` returns to device
- [ ] (plan B) TUSB422 probes (`VID/PID 0451:0422`), C-to-A adapter and a C hub detected, roles switch on plug
- [ ] (D/E) adapter enumerates, `/dev/dri/card1` appears, sway shows a second output
