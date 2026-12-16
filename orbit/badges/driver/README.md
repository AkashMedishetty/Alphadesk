# @orbit/pantum-driver

Open driver for the **Pantum BP2300 / BP2310 series** (USB-only mono lasers) so the badge kiosk and the
station can print **directly over USB**, with no PC, no CUPS and no Pantum binary — in the browser
(WebUSB on the Lenovo Tab 4 8 Plus) or in Node (Linux `/dev/usb/lp*`, any CPU incl. arm64).

* `encodePantumJob(pages, opts)` — 8-bit gray bitmaps → the printer's USB page language
  (PJL + "PL" records + JBIG1 bands). Pure TypeScript, isomorphic, no dependencies.
* `decodePantumJob(bytes)` — inspector/decoder for the same stream (tests, USB capture debugging).
* Transports implementing `PrinterTransport { write, deviceId, close }`:
  `@orbit/pantum-driver/webusb` (browser), `@orbit/pantum-driver/node` (Linux usblp).
* `makeTestPage(size)` — full-sheet calibration/test page.

The format is documented in [FORMAT.md](FORMAT.md). It was derived black-box: Pantum's official Linux
filter was run in a container on rasters we generated and its output observed. **No Pantum file is in
this repository** (the fixtures in `test/fixtures/` are the official filter's output for *our* test
bitmaps; regenerate them with `npm run fixtures` on a machine that has the official driver installed).

## Status and verification level

| What | Level |
|---|---|
| Stream encoder | **Byte-identical to the official Pantum filter** in an x86-64 container: 66 fixed cases, 1,300 random cases, 16 full CUPS-chain (PDF → Ghostscript → filter) cases. |
| JBIG1 coder | Identical to jbig-kit `pbmtojbg` on 60 references; decoder round-trips. |
| Transports | Unit-tested against fakes (WebUSB device, sysfs tree). |
| **Real printer** | **Not yet tested.** Nothing has been sent to a physical BP2310. Do the [first-print procedure](#safe-first-print-procedure) before using it at an event. |

Why our own encoder: Pantum ships the Linux driver for this series **only as `amd64`** (`pantum_*_amd64.deb`
in both the BP2300-series package V1.1.167 and the universal package V1.1.186; the AUR package is
x86_64-only too). There is no arm64 or Android build of the filter, so neither the tablet nor an
arm64 Orbit OS / Raspberry Pi could run it (except under box64/qemu-user, untested). This package
replaces it.

## Usage

```ts
import { encodePantumJob, printPantumJob, type GrayBitmap } from '@orbit/pantum-driver';

// pages: full-sheet bitmaps at 600 dpi (A6 = 2480 × 3496 px), 0 = black, 255 = white
const bytes = encodePantumJob(pages, {
  pageSize: 'A6',          // PPD name, or { widthMm, heightMm }, or { widthPt, heightPt }
  mediaType: 'Thick',      // Plain | Thick | Envelope | Transparency | Cardstock | Tissue | Label
  darkness: 2,             // 0 lighter | 2 normal | 4 darker
  tonerSave: false,        // forces darkness 0 (like the official driver)
  copies: 1,               // 1–999, the printer repeats the page
  collate: false,          // multi-page + copies: true repeats the sequence instead
  // origin: 'page' (default) → the bitmap is the whole sheet; the printer's 5 mm hardware
  //         margin (118 px at the left/top) is cut off, just as with the official driver.
});
```

| Option | Values | Notes |
|---|---|---|
| `pageSize` / `customMm` | 22 coded sizes (A4, Letter, Legal, B5 = JIS 182×257, ISOB5 = 176×250, A5, A6, B6, Statement, Executive, Folio, 16K/32K, envelopes, Postcard …) or custom | Custom limits from Pantum's PPD: width 74.8–218 mm, height 147.8–360 mm. Smaller sheets (e.g. 90 × 120 mm badges) must be printed on a larger sheet (A6) or a custom size within the limits. |
| `mediaType` | Plain, Thick, Envelope, Transparency, Cardstock, Tissue, Label | Thick/Envelope/Transparency/Cardstock/Label set the stream's "heavy media" flag (printer fuser/speed mode). |
| `darkness` | 0, 2, 4 | |
| `tonerSave` | boolean | |
| `copies`, `collate` | | |
| `rotate180`, `negative` | boolean | Same as the PPD's ImageRotation / NegativePrint. |
| `inputSlot` | `'auto'` only | The stream has no tray field. The printer takes the manual-feed sheet if one is inserted. |
| `dpi` | 600 only | The only resolution of this series. |
| `origin` | `'page'` \| `'printable'` | `'printable'` = bitmap already covers only the printable area (what CUPS sends). |
| `jobOwner`, `jobTime` | | PJL cosmetics. |

Gray is converted with the driver's own 16 × 16 screen, so previews can use `screenBit` to show
exactly what will print. Encoding cost (x86 laptop, Node): A6 page 45–65 ms, A4 150–290 ms;
expect ~5–10× on the tablet's Snapdragon 625 — run it in a worker in the kiosk.

### Browser / kiosk (WebUSB)

```ts
import { encodePantumJob } from '@orbit/pantum-driver';
import { requestPantumPrinter, reconnectPantumPrinter } from '@orbit/pantum-driver/webusb';

// once, from a tap in staff setup (user gesture required):
const printer = (await reconnectPantumPrinter()) ?? (await requestPantumPrinter());
console.log(await printer.deviceId());       // "MFG:Pantum;CMD:…;MDL:BP2310 series;…"
await printer.write(encodePantumJob(pages, opts), (sent, total) => progress(sent / total));
const st = await printer.portStatus();       // { paperEmpty, selected, error } — if supported
```

* Chooser filters: vendor id **0x232B** (Pantum) and USB class **7** (printer).
* Printer class 0x07 is **not** on WebUSB's protected-class list (audio, HID, mass storage, smart card,
  video, audio/video, wireless controller), so Chrome allows claiming it. Confidence: high for the
  Chrome rule, but **not yet tried with this printer**.
* WebUSB needs a **secure context** (HTTPS or `localhost`). A kiosk served from
  `http://<station-ip>:7300` will have no `navigator.usb`. Options: serve the kiosk over HTTPS
  (certificate trusted on the tablet), host the PWA on an HTTPS origin and talk to the station by
  API, or on a dedicated kiosk tablet enable `chrome://flags/#unsafely-treat-insecure-origin-as-secure`
  for the station origin.
* **Android permission flow** (Chrome for Android has WebUSB since Chrome 61): tap → Chrome's
  device chooser → pick the printer → Android's system dialog "Allow Chrome to access <device>?" →
  the page can open it. Chrome remembers the site permission, so `reconnectPantumPrinter()` (via
  `navigator.usb.getDevices()`) works on later visits without the chooser; Android's own per-device
  grant generally lasts until the device is unplugged, so after re-plugging the printer the system
  dialog may appear once more when the page opens it. Confidence: medium — verify on the tablet.
* The Tab 4 8 Plus has a USB-C port with OTG: use a USB-C OTG adapter + the printer's USB-B cable. The
  printer is self-powered. While the port is used for OTG the tablet usually **cannot charge** — plan
  battery life for the event (or test a USB-C hub with power delivery; many older tablets do not
  support charge-while-host).
* Chrome on Android 8 receives no new Chrome versions any more; WebUSB is in the last version it got,
  but keep an eye on this if the tablet stays on stock Android.
* On desktop Linux Chrome cannot claim the interface while the `usblp` kernel driver owns it
  (unbind it or use the Node transport instead).

### Node / station on Linux (`/dev/usb/lp*`)

```ts
import { encodePantumJob } from '@orbit/pantum-driver';
import { listUsbLpPrinters, UsbLpTransport } from '@orbit/pantum-driver/node';

const found = await listUsbLpPrinters();    // [{ path: '/dev/usb/lp0', deviceId, manufacturer, model }]
const lp = await UsbLpTransport.openFirstPantum();
await lp.write(encodePantumJob(pages, opts));
await lp.close();
```

Works on any architecture (arm64 Orbit OS, Raspberry Pi, x86). The station user needs write access
to `/dev/usb/lp0` (usually group `lp`: `sudo usermod -aG lp <user>`). If CUPS is installed, do not
also give it a queue for this printer (both would write to the same device). The Device ID comes from
`/sys/class/usbmisc/lpN/device/ieee1284_id`.

Termux on Android cannot open USB devices directly (it would need the Termux:API USB bridge); use the
WebUSB path on Android.

### Android native PrintService (documentation only, not built)

A small Android app could expose the printer to *every* app's print dialog:

1. `PrintService` subclass; `onCreatePrinterDiscoverySession()` adds one `PrinterInfo` with
   `PrinterCapabilitiesInfo`: 600 × 600 dpi, monochrome, media sizes = the coded sizes in FORMAT.md §5
   plus the badge sizes, margins 5 mm.
2. USB: `UsbManager.getDeviceList()` → device with vendor id 0x232B (9003) or an interface of class 7;
   permission via `UsbManager.requestPermission(device, PendingIntent)` (mutable PendingIntent on
   Android 12+), or declare an `USB_DEVICE_ATTACHED` intent filter with
   `<usb-device vendor-id="9003" />` so the user can tick "use by default for this device" once.
   `openDevice()` → `claimInterface(iface, true)` → `bulkTransfer(outEndpoint, chunk, len, timeout)`
   in 16 KiB chunks. Device ID: `controlTransfer(0xA1, 0, configIndex, (iface << 8) | alt, buf, 1024, t)`.
3. `onPrintJobQueued(job)`: read the PDF from `job.document.data`, render each page with
   `PdfRenderer` **in bands** (render a 256-row slice at 600 dpi with a translate matrix — a full A4
   ARGB page at 600 dpi would need 140 MB), convert to gray, then encode with a Kotlin port of
   `src/pantum.ts` + `src/jbig.ts` + `src/qm.ts` (~900 lines, the fixtures here serve as its tests),
   write, `job.complete()`.

## Integration: a new `usb-direct` backend

Nothing in `station/` or `kiosk/` was changed by this package. Proposed integration:

### Media-profile mapping (both sides)

| Station `MediaProfile` | `PantumJobOptions` |
|---|---|
| `pageSize` `A4`/`A5`/`A6`/`Letter`/`Legal` | same name |
| `pageSize` `B5` (station = ISO 176 × 250) | `'ISOB5'` — Pantum's `B5` is JIS 182 × 257 |
| `pageSize` `4x6` | `{ widthMm: 101.6, heightMm: 152.4 }` |
| `pageSize` `Custom` + `customWmm/customHmm` | `{ widthMm, heightMm }` (validate the PPD limits above in the editor) |
| `mediaType` | one of `MEDIA_TYPES` (`Card` → `Cardstock`, `Thin` → `Tissue`) |
| `darkness` | `'0'`/`'1'`/light → 0, `'2'`/`'3'`/normal → 2, `'4'`/`'5'`/dark → 4 |
| `driverOptions.TonerMode` = `True` | `tonerSave: true` |
| `copies`, `collate` | same |
| `inputSlot`, `resolution` | ignored (auto, 600) |
| `offsetXmm/offsetYmm/scalePct/orientation` | already applied by the renderer into the bitmap |

Render the badge page as a **full-sheet** bitmap at **600 dpi** with `origin: 'page'` (default). The
printer cannot print the outer 5 mm on any edge.

The editor's dropdowns can be filled from the package itself instead of `lpoptions -l`:
`NAMED_SIZES`, `Object.keys(MEDIA_TYPES)`, darkness 0/2/4, toner save on/off.

### Station (`badges/station/src/printers/usb-direct.ts`)

* Add `'usb-direct'` to `BackendKind` and the `printers.backend` column; `uri` = `/dev/usb/lp0` (or
  `usblp:auto`).
* `probe()`: `listUsbLpPrinters()` → `deviceId`, `makeAndModel` from the parsed ID, formats
  `['application/vnd.pantum-pl']`, resolutions `[600]`, `driverOptions` built from the lists above.
* `renderPlan()`: `{ dpi: 600, marginsMm: 5 }`.
* `submit(req)`: `encodePantumJob(req.pages, mapProfile(req.profile, req.page))` →
  `UsbLpTransport.open(uri)` → `write` → `close`; `externalId` = local counter. Reject if `req.dpi !== 600`.
* `jobState()`: `done` once all bytes were written (the stream is one-way; the printer gives no
  per-job completion), `failed` on write errors (EIO/ENODEV = cable/power, EBUSY = another process).
* `status()`: `offline` if the device node is gone; otherwise `idle` — paper-out/jam are not visible
  through `/dev/usb/lp` without an ioctl (`LPGETSTATUS`, not reachable from plain Node).
* `cancel()`: no-op once written (aborting mid-stream leaves the printer waiting for the rest of a page).
* Discovery: add `listUsbLpPrinters()` results next to `lpinfo -v` in `POST /api/printers/discover`.

### Kiosk (`badges/kiosk/src/lib/usb-direct.ts`)

* New print path next to station and dialog: render the page with core at 600 dpi in the worker,
  `encodePantumJob` in the worker, transfer the bytes to the main thread, `printer.write(bytes)`.
* Staff → Printer setup: a "Connect USB printer" button calling `requestPantumPrinter()` (must be in
  the tap handler), then show `deviceId()`; on app start call `reconnectPantumPrinter()`.
* Before each job, `portStatus()` (if the printer answers it): `paperEmpty` → show the
  "out of paper" message from the station's `blockingProblem` wording.
* Needs the secure-context fix described above.

## Safe first-print procedure

Do this once with the real printer before any event; stop at the first unexpected result and keep
the printer's panel/LED state and the files for diagnosis.

1. **Identify the device** (any Linux machine, including a Pi or the station box):
   `lsusb -d 232b:` and `lsusb -v -d 232b: | grep -E 'idProduct|bInterfaceClass|bInterfaceProtocol|bEndpointAddress'`,
   `cat /sys/class/usbmisc/lp0/device/ieee1284_id`. Expect `MFG:Pantum;…MDL:BP2310…`. Note the product
   id (unknown to us so far) and whether the printer interface is protocol 2 (bidirectional).
2. **Dry run**: `npx tsx scripts/print-test-page.ts --out /tmp/a4.prn --size A4`
   (prints `encoded … bytes, 1 page(s), raster 4736x6780`).
3. **Plain A4, tray, one sheet**:
   `npx tsx scripts/print-test-page.ts --device /dev/usb/lp0 --size A4 --media Plain`.
   Expected: one sheet with a frame 8 mm inside the paper edge, mm rulers, a centre crosshair, a filled
   triangle at the top-left and a 10-step gray wedge. Measure the frame distance from each edge (should
   be 8 mm ± 1 mm) and check the wedge steps are distinguishable. If an x86 PC with the official driver
   is available, print the same page through CUPS for a side-by-side comparison.
4. **A6 plain paper**: `--size A6` (tray guides set to A6, or the manual slot). Then a real badge from
   the station/kiosk on plain A6.
5. **Synthetic stock**: only **laser-rated (polyester) synthetic** sheets — polypropylene/"inkjet"
   synthetic can melt onto the fuser. Single sheet through the manual slot, check the printer manual's
   maximum media weight. Print with `--media Plain` first, then `--media Thick` (heavy-media mode); check
   toner adhesion (scratch/tape test), curl and any surface gloss change, and let the printer cool
   between tries. Use the lightest setting that gives good adhesion; follow the paper maker's guidance.
6. **Tablet**: open the kiosk (secure context) in Chrome on the Tab 4 8 Plus, connect via OTG, run
   Staff → Printer setup → Connect, print the test page on A4, then a badge.

## Development

```sh
cd badges/driver
npm install
npx vitest run            # all tests (live official-filter tests skip when the filter is absent)
npx tsc --noEmit -p .     # typecheck
npx tsx scripts/print-test-page.ts --list
```

Differential testing against the official filter needs an x86-64 Linux machine with CUPS and the
Pantum BP2300-series Linux driver installed (`/usr/lib/cups/filter/pt2500Filter`, PPD under
`/usr/share/cups/model/Pantum/`; override with `PANTUM_FILTER` / `PANTUM_PPD`):

```sh
npx vitest run test/official-live.test.ts          # 66 cases, live
npx tsx scripts/differential.ts 1000 2              # random matrix, byte comparison
npx tsx scripts/differential.ts --chain file.pdf MediaType=Thick Density=4
npm run fixtures                                    # regenerate test/fixtures from the filter
```

## Known gaps and risks

* Not yet tested on a physical printer (see above). The stream is byte-identical to Pantum's own
  driver, so the main remaining risks are in USB transport (claiming, chunking, Android permissions),
  not in the page format.
* A handful of constant fields (`[1F]`, `[11]`, `3C 3C`, `00 20`, band words 28/36/40) are copied
  without knowing their meaning; they never changed under any option.
* No status read-back other than USB `GET_PORT_STATUS`.
* Manual duplex (`[1B]` record), 1200 dpi and density 1/3 are not implemented.
* JBIG: the 3-line template with several stripes per image is not bit-exact with jbig-kit (the
  printer stream never uses it).
