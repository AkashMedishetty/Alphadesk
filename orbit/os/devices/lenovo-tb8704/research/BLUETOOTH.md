# Bluetooth on the TB-8704 (WCNSS / btqcomsmd) + a native settings page

Status: hci0 already appears on the tablet. Priority 3.

## TL;DR

* The hardware path works: WCN3680 (iris) + Pronto firmware `wcnss.mdt` (already shipped from
  `modem.img`), `btqcomsmd` gives `hci0` over SMD. No separate BT firmware or NV file is needed
  (`WCNSS_qcom_wlan_nv.bin` is Wi-Fi calibration).
* **Missing piece: the BD address.** `btqcomsmd` sets `HCI_QUIRK_USE_BDADDR_PROPERTY`; with no
  `local-bd-address` in the DT the kernel starts hci0 as **unconfigured**
  (`net/bluetooth/hci_sync.c`: `invalid_bdaddr … hci_dev_set_flag(hdev, HCI_UNCONFIGURED)`), and
  `bluetoothd` ignores it until an address is set. Fix in the DT (best, address from Android) or at
  boot with `btmgmt public-addr` ([`bluetooth/bt-address.start`](bluetooth/bt-address.start)).
* Userspace on Alpine: `bluez bluez-openrc bluez-btmgmt` (+ `pipewire-spa-bluez` for A2DP audio),
  `rc-update add bluetooth default`.
* Settings page: device-service endpoints backed by one long-lived `bluetoothctl` (it is also the
  pairing agent), draft module [`bluetooth/orbit-bluetooth.mjs`](bluetooth/orbit-bluetooth.mjs).
* **First thing to try:** `btmgmt info` → if "unconfigured", `btmgmt --index 0 public-addr <addr>`,
  then `bluetoothctl power on; scan on`.
* **Confidence:** high (the same WCNSS BT stack is used on every msm8916/msm8953 mainline phone; the
  TB-8704F port reached "hci interface ready" on Android with it).

## 1. Evidence

* Our tablet today: `hci0` exists, `btqcomsmd`/`btqca` loaded (wcnss PIL running).
* msm8953-mainline 7.1.3 `drivers/bluetooth/btqcomsmd.c`: `btqcomsmd_setup()` →
  `hci_set_quirk(hdev, HCI_QUIRK_USE_BDADDR_PROPERTY)` ("Devices do not have persistent storage
  for BD address. Retrieve it from the firmware node property."); `set_bdaddr` = `qca_set_bdaddr_rome`.
* `msm8953.dtsi`: `wcnss_bt: bluetooth { compatible = "qcom,wcnss-bt"; }` under the WCNSS SMD edge —
  the node that takes `local-bd-address`.
* SnisLab TB-8704F DTS uses `&wcnss_bt { local-bd-address = [ 02 00 4f 70 b8 02 ]; }` ("locally
  administered BD address for bring-up"); their Android 16 build reaches `hci interface 0 ready`.
* postmarketOS solves the same problem for msm8916/msm8953 phones with `bootmac` (udev rule +
  `btmgmt public-addr`, pmaports `main/bootmac`); it is not packaged in Alpine, hence the small
  local.d script here.

### What to extract from Android

```sh
adb shell settings get secure bluetooth_address          # e.g. 80:CF:41:xx:xx:xx (Settings → About → Status)
adb root; adb shell ls -la /persist/bluetooth/ /persist/.bt_nv.bin 2>/dev/null
adb shell getprop | grep -iE 'bdaddr|btmac|bt.*addr'
```
From the backup: `debugfs -R 'ls -l /' persist.img` and look for `.bt_nv.bin` / `bluetooth/`; the
address is stored byte-reversed after a short header — compare with the Settings value.

## 2. Getting BlueZ working

1. **Address (pick one)**
   * DT (per tablet, the real address): `local-bd-address` is **little endian** — for
     `80:CF:41:12:34:56` write
     ```dts
     &wcnss_bt {
         local-bd-address = [ 56 34 12 41 cf 80 ];
     };
     ```
   * Boot script: put the address into `/etc/orbit/bt-address` (or let the script derive a stable
     locally administered one from the eMMC CID) and install
     [`bluetooth/bt-address.start`](bluetooth/bt-address.start) as `/etc/local.d/bt-address.start`
     (`rc-update add local default`).
2. **Packages / services** (add to `tools/build-rootfs.sh`):
   ```sh
   apk add bluez bluez-openrc bluez-btmgmt pipewire-spa-bluez
   rc-update add bluetooth default
   ```
   Kernel options: [`kernel/bluetooth.config`](kernel/bluetooth.config) (`BT_HIDP` for keyboards/mice,
   `UHID` for BLE HID, `BT_RFCOMM`/`BNEP` for serial/tethering, crypto for LE pairing).
3. **Tests**
   ```sh
   btmgmt info                       # hci0: … addr 80:CF:41:…  current settings: powered …  (not "unconfigured")
   bluetoothctl show                 # Controller … Powered: yes
   bluetoothctl --timeout 15 scan on # devices appear
   bluetoothctl pair AA:BB:… ; bluetoothctl trust AA:BB:… ; bluetoothctl connect AA:BB:…
   wpctl status                      # a BT headset shows up as a sink (A2DP) after connect
   ```
   Check Wi-Fi throughput while streaming A2DP (2.4 GHz coexistence is handled in the WCNSS firmware;
   prefer 5 GHz Wi-Fi).
4. **A2DP audio** needs the session PipeWire/WirePlumber to reach `org.bluez` on the system bus. If
   WirePlumber logs `org.bluez … AccessDenied`, add a D-Bus policy
   `/etc/dbus-1/system.d/orbit-bluez.conf` allowing user `orbit` to talk to `org.bluez` (the stock
   policy only allows root and group `lp` on some versions).

## 3. Native settings page — design

Backend: extend `orbit/os/device/orbit-device.mjs` (runs as root, `bluetoothctl` talks to `bluetoothd`
over the system bus). Same rules as the Wi-Fi endpoints: client origin only, `X-Orbit-Device: 1`,
addresses validated against `^[0-9A-F]{2}(:[0-9A-F]{2}){5}$`, `execFile`/`spawn` without a shell.

| Method & path | Body | Response / effect |
|---|---|---|
| `GET /bluetooth` | — | `{ available, powered, discovering, address, name, pending, lastError, devices:[{address,name,icon,paired,trusted,connected,rssi,battery}] }` |
| `POST /bluetooth/power` | `{on}` | `bluetoothctl power on/off` |
| `POST /bluetooth/scan` | `{on}` | discovery on/off; auto-off after 30 s |
| `POST /bluetooth/pair` | `{address}` | starts pairing; if the device needs a passkey confirmation, `GET /bluetooth` returns `pending:{address,kind:"confirm",passkey:"123456"}` |
| `POST /bluetooth/pair/confirm` | `{accept}` | answers the agent prompt; on success the backend also sends `trust` + `connect` |
| `POST /bluetooth/connect` / `disconnect` / `forget` | `{address}` | `bluetoothctl connect/disconnect/remove` |
| `POST /bluetooth/name` (optional) | `{name}` | `bluetoothctl system-alias <name>` |
| `GET /bluetooth/events` (optional) | — | server-sent events from the coprocess output (`[NEW]`, `[CHG] … Connected: yes`) so the page does not poll |

Implementation notes ([`bluetooth/orbit-bluetooth.mjs`](bluetooth/orbit-bluetooth.mjs), syntax-checked):
* One interactive `bluetoothctl` child process registers itself as `agent KeyboardDisplay` +
  `default-agent` and stays alive (restarted on exit). Its output (ANSI stripped) is parsed for
  `Confirm passkey NNNNNN`, `Authorize service`, `Enter PIN code`, `Pairing successful`,
  `Failed to pair`. Discovery runs in this process, so found devices stay in BlueZ's cache.
* State comes from short non-interactive calls (`bluetoothctl show`, `devices`, `info <mac>`) — simple
  and robust; a D-Bus client (e.g. `dbus-next`) would be faster but adds a dependency.
* UI (Orbit shell, QML): a list with sections *Connected / Paired / Available*, icons from BlueZ's
  `Icon` (`audio-headphones`, `input-keyboard`, `input-mouse`, `phone`), battery when the device reports
  it, a "Scan" button with a 30 s spinner, and a modal for `pending.kind === 'confirm'` showing the
  passkey with Accept/Reject. Status bar icon from `powered` + any `connected`.
* Wire format examples:
  ```sh
  curl -s -H 'X-Orbit-Device: 1' http://127.0.0.1:8790/bluetooth | jq .
  curl -s -H 'X-Orbit-Device: 1' -H 'content-type: application/json' \
       -d '{"address":"AA:BB:CC:DD:EE:FF"}' http://127.0.0.1:8790/bluetooth/pair
  ```

## 4. Test checklist

- [ ] `btmgmt info` shows a valid, stable address after reboot (not unconfigured, not `00:00:00:00:5A:AD`)
- [ ] `bluetoothctl power on`, scan finds a phone; pairing with passkey confirmation works through the page
- [ ] BT headphones: A2DP sink in `wpctl status`, audio plays, volume keys work, reconnect after reboot
- [ ] BT keyboard/mouse (HID) works in sway
- [ ] Wi-Fi still OK while A2DP streams (iperf over 2.4 GHz and 5 GHz)
- [ ] suspend/resume (later): hci0 survives
