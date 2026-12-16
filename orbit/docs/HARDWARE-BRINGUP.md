# Hardware bring-up: Mac + Lenovo Tab 4 8 Plus + Pantum BP2310 (USB)

Goal: confirm on real hardware that (1) our open Pantum driver prints correctly, (2) the tablet can drive the printer
over USB-OTG from Chrome (WebUSB), (3) the tablet can charge while doing it. Run top to bottom; stop at the first
failure and record the output. Steps marked 🧑 need a person at the desk.

## 0. Mac prep (once)

```bash
# Node 22 + Android platform tools
brew install node@22 android-platform-tools
git clone -b claude/gracious-faraday-7zhjlf https://github.com/AkashMedishetty/Alphadesk.git ~/Orbit/Alphadesk
cd ~/Orbit/Alphadesk/orbit/badges/driver && npm ci
```

## 1. Printer → Mac (USB) — identify it

🧑 Plug the BP2310 into the Mac with its USB-B cable and switch it on. Load plain A4.

```bash
system_profiler SPUSBDataType | grep -i -A14 pantum          # vendor id (expect 0x232b), product id, serial
/usr/libexec/cups/backend/usb 2>/dev/null | grep -i pantum   # prints the usb:// URI and the IEEE-1284 device id (MFG/MDL/CMD)
```
Save both outputs into `badges/driver/hardware/bp2310-usb.txt` (create the folder) — the product id and the `CMD:`
command set are the two facts the driver still needs from real hardware.

## 2. First real print from the Mac (safe procedure)

```bash
cd ~/Orbit/Alphadesk/orbit/badges/driver
npx tsx scripts/print-test-page.ts --out /tmp/orbit-a4.prn --size A4 --media Plain     # dry run → file
URI="$(/usr/libexec/cups/backend/usb 2>/dev/null | grep -i pantum | awk '{print $2}' | head -1)"
sudo lpadmin -p OrbitRaw -E -v "$URI" -m raw    # raw queue: CUPS passes our bytes through untouched
lp -d OrbitRaw /tmp/orbit-a4.prn
```
If `-m raw` is refused on this macOS version, add the printer normally (System Settings → Printers) and send with
`lp -d <that queue> -o raw /tmp/orbit-a4.prn`.

🧑 Check the page: a frame 8 mm in from every edge, distinct grey-wedge steps, sharp text. Then:

```bash
npx tsx scripts/print-test-page.ts --out /tmp/orbit-a6.prn --size A6 --media Plain && lp -d OrbitRaw /tmp/orbit-a6.prn
```
🧑 A6 sheet through the manual slot. Then ONE laser-rated synthetic (non-tear) sheet: first `--media Plain`, then
`--media Thick`; check toner adhesion (scratch test with a fingernail) and curl. Note which media type works.

## 3. Tablet → Mac (USB debugging)

🧑 On the tablet: Settings → About tablet → tap **Build number** 7× → Developer options → **USB debugging** on.
Connect the tablet to the Mac, tap **Allow** on the tablet.

```bash
adb devices -l
adb shell getprop ro.build.version.release        # Android version
adb shell getprop ro.product.cpu.abilist          # 64-bit capable?
adb shell dumpsys package com.android.chrome | grep -m1 versionName   # Chrome version (WebUSB needs a recent one)
adb shell dumpsys battery
# switch to wireless adb so the USB-C port is free for the printer
adb tcpip 5555 && sleep 2 && adb connect "$(adb shell ip -f inet addr show wlan0 | awk '/inet /{print $2}' | cut -d/ -f1):5555"
```

## 4. Tablet → printer over USB-OTG (after the badge kiosk build lands)

🧑 Unplug the tablet from the Mac. Connect tablet USB-C → OTG adapter (with charging pass-through) → printer USB-B.
Plug the charger into the adapter.

```bash
adb shell dumpsys battery | grep -E 'AC powered|USB powered|status|level'   # is it charging while in host mode?
adb shell dumpsys usb | grep -i -A3 pantum                                    # does Android see the printer?
```
Run the station/kiosk on the Mac and expose it to the tablet as **localhost** (a secure context, required by WebUSB):
```bash
cd ~/Orbit/Alphadesk/orbit/badges/station && npm ci && npm start      # :7300
adb reverse tcp:7300 tcp:7300
adb shell am start -a android.intent.action.VIEW -d http://localhost:7300/#/staff/printer
adb exec-out screencap -p > /tmp/tablet.png                            # screenshot to check the screen
```
🧑 In the kiosk: Printer setup → **Connect USB printer** → pick the Pantum → allow the Android permission dialog →
**Test page**. Then a real badge in A6.

## 5. Record results

Write into `badges/driver/hardware/RESULTS.md`: Android + Chrome versions, USB ids + 1284 id, each print (OK / issue),
charging-while-OTG (yes/no), media type that works for the synthetic sheets, any calibration offsets measured.
