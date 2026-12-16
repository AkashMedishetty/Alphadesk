# @orbit/badge-core

Isomorphic TypeScript toolkit for **driverless badge printing** (Orbit Badge Station): JSON badge templates →
8-bit gray bitmap → PWG Raster / Apple Raster (URF) → IPP `Print-Job` over HTTP. No printer driver, no DOM,
no Node APIs in core — the kiosk preview (browser) and the printed page (Node station) are produced by the
same code and are pixel-identical. Built for a Pantum BP2310 (Mopria/AirPrint) driven from a Lenovo Tab 4 8 Plus.

```
import { ... } from '@orbit/badge-core';        // isomorphic (browser + Node)
import { ... } from '@orbit/badge-core/node';   // Node only: loadDefaultFonts, FakeIppPrinter
```

Dependencies (all pure JS): `opentype.js` (font parsing), `qrcode-generator` (QR), `fflate` (zlib for PNG).
Font: **Inter** Regular 400 / SemiBold 600 / ExtraBold 800 in `assets/` — SIL Open Font License 1.1,
see `assets/LICENSE-Inter-OFL.txt` (keep it next to the fonts when redistributing).

## Quick start (Node / station)

```ts
import { getBuiltinTemplate, renderBadge, IppClient, chooseFormat, parsePrinterStatus, printPages } from '@orbit/badge-core';
import { loadDefaultFonts } from '@orbit/badge-core/node';

const fonts = loadDefaultFonts();                       // cached per process (~100 ms first time)
const client = new IppClient({ uri: 'ipp://192.168.1.50/ipp/print' });   // → http://192.168.1.50:631/ipp/print
const gpa = await client.getPrinterAttributes();
const status = parsePrinterStatus(gpa.printerAttributes);  // state, toner %, out of paper, margins, media…
const { format, dpi } = chooseFormat(gpa.printerAttributes); // PWG @300 preferred, URF fallback

const t = getBuiltinTemplate('a6-portrait')!;
const page = renderBadge(t, { code: 'ORB-42', first: 'Priya', last: 'Raghunathan', company: 'Northwind', category: 'Speaker' },
  { fonts, dpi, context: { eventName: 'Orbit Summit 2026', eventDate: '14–15 March' }, printerMarginMm: status.marginsMm ?? 4 });
const job = await printPages(client, [page], { format, dpi, template: t, jobName: 'Badge ORB-42' });
await client.waitForJob(job.jobId);
```

## Browser (kiosk)

```ts
import { loadFontsFromUrls, renderBadge, grayToRgba, encodePng } from '@orbit/badge-core';
const fonts = await loadFontsFromUrls('/assets/badge-core/');  // serve core/assets/ there (lazy-load: ~1 MB, cache in SW)
const page = renderBadge(template, attendee, { fonts, dpi: 150 });
ctx.putImageData(new ImageData(grayToRgba(page), page.width, page.height), 0, 0);   // or encodePng(page) → <img>
```
Run rendering in a Web Worker for the < 600 ms budget; everything is synchronous and transferable (`Uint8Array`).

## API

### Bitmaps & rasterizer (`bitmap.ts`, `raster.ts`)
- `GrayBitmap {width, height, data: Uint8Array}` — 0 = black, 255 = white.
- `createBitmap`, `fillRect` (AA), `hline`/`vline`/`dashedLine`, `cropMarks`, `rotate90`/`rotate180`, `scaleBitmap`
  (area-average down / bilinear up), `multiplyInto` (white = transparent), `copyInto`, `cropBitmap`, `rgbaToGray`,
  `grayToRgba`, `levels`, `inkBounds`, `inkCoverage`, `bitmapsEqual`.
- `Path` (`moveTo/lineTo/quadTo/cubicTo/close/rect/roundRect/ellipse`) and `fillPath(bitmap, path, {value, clip, fillRule})`:
  scanline fill, nonzero (default) or even-odd, 4× vertical supersampling + exact horizontal span coverage.

### Fonts & text (`font.ts`, `text.ts`)
- `loadFont(bytes, {family?, weight?})`, `createFontSet(faces, fallbacks)`, `pickFace(set, weight)`,
  `loadFontsFromUrls(baseUrl, fetch?, fallbackUrls?)`, `DEFAULT_FONT_ASSETS`, `FONT_ASSET_DIR`.
- Node: `getDefaultFontBytes(weight)`, `loadDefaultFonts(fallbackFiles?)`, `ASSETS_DIR`.
- `sanitizeText(text, fonts, weight)` → `{text, removed}`: NFC, strips control chars and any character no face
  (primary or fallback) can draw — never prints `.notdef` boxes. Add e.g. Noto Sans Devanagari as a fallback
  face to print Indic names (per-character fallback; complex-script shaping is not performed).
- `shapeLine` (GSUB ligatures + GPOS kerning + letter-spacing), `fitText(text, face, fallbacks, {width, height,
  maxSize, minSize, maxLines, lineHeight, letterSpacingEm, capsOnly})` (largest size that fits, word-wraps up to
  `maxLines`, ellipsis as last resort), `drawFitted`, `drawLine`, `ellipsize`.

### QR (`qr.ts`)
`encodeQr(text, ecc='M')` → module matrix (auto Numeric/Alphanumeric/Byte UTF-8, smallest version);
`drawQr(bitmap, matrix, x, y, w, h, {quietZone, align, valign})` snaps modules to whole printer dots.

### Templates & rendering (`templates.ts`, `render.ts`)
- `BadgeTemplate` (JSON, mm): `page {width,height,media,mediaType}`, `badge {width,height}`, `safeMarginMm`,
  `slots[] {x, y, rotate 0|90|180|270, face 'front'|'back', badge}`, `cropMarks`, `foldLines`, `front[]`, `back[]`, `sheet[]`.
- Elements: `{type: 'text'|'band'|'qr'|'logo'|'rule'|'box', field | text ('{{field}}' placeholders), fallback, box {x,y,w,h},
  align, valign, maxFontPt, minFontPt, weight, uppercase, inverted, maxLines, lineHeight, letterSpacing, thicknessMm,
  radiusMm, padMm, gray, ecc, quietZone, hideIfEmpty}`.
- Fields: `first last fullName initials company title category code email phone extra.<key>` and context
  `event eventDate venue backText <any>`.
- Built-ins (`BUILTIN_TEMPLATES`, `getBuiltinTemplate(id)`): `a6-portrait` (A6 card), `a4-fold` (front top-left,
  back upside-down bottom-left; fold right half back, then bottom half back), `a4-4up` (4× 98×138 mm, crop marks),
  `insert-4x3` (4× 102×76 mm landscape inserts rotated on A4, crop marks).
- `validateTemplate(json)`, `badgesPerSheet`, `slotFootprint`, `PAGE_SIZES`.
- `renderBadge(template, attendee, {fonts, dpi=300, logo?, slot?, context?, printerMarginMm=4, cropMarks?, foldGuides?})`
  → `RenderedPage` (a `GrayBitmap` of the whole media page + `warnings[]`). Content is uniformly shrunk if the
  printer's unprintable margins exceed the template's safe area; nothing is drawn outside the printable area.
- `renderSheet(template, attendees[], opts)` → pages (fills every slot), `renderFace`, `renderTestPage`, `resolveField`,
  `contentScaleFor`, `mmToPx`, `pageSizePx`.

### Raster formats (`pwg.ts`, `urf.ts`, `rle.ts`, `png.ts`)
- `encodePwgRaster(pages, {dpi, pageSizeName, pageSizeMm, mediaType, printContentOptimize, printQuality})` — `RaS2`
  + 1796-byte headers (MediaClass `PwgRaster`, HWResolution, PageSize in points, sgray_8: BitsPerColor 8,
  BitsPerPixel 8, ColorOrder 0, ColorSpace 18, NumColors 1, TotalPageCount, Cross/FeedTransform 1, ImageBox,
  PrintQuality, PageSizeName). `decodePwgRaster`, `buildPwgHeader`, `parsePwgHeader`.
- `encodeUrf(pages, {dpi, quality, duplex})` — `UNIRAST\0` + page count + 32-byte page headers (8 bpp, colour space
  0 = sGray, duplex 1 = simplex). `decodeUrf`.
- Shared PackBits-style line-repeat + run compression: `encodeRasterPixels` / `decodeRasterPixels` (decoder also
  handles code 128 = fill rest of line white).
- `encodePng(bitmap, {dpi, level})` (8-bit gray) / `decodePng(bytes)` (gray/RGB/RGBA/palette/16-bit → gray, for logos).

### IPP (`ipp.ts`, `ipp-client.ts`, `printer.ts`, `job.ts`)
- Codec: `encodeIpp(msg)` / `decodeIpp(bytes)` for IPP 1.1/2.0 — groups operation/job/printer/unsupported/end; tags
  integer, boolean, enum, octetString, dateTime, resolution, rangeOfInteger, text/name (with & without language),
  keyword, uri, uriScheme, charset, naturalLanguage, mimeMediaType, collections (nested, multi-valued), out-of-band.
  Builders `attr.*`, helpers `simplifyAttributes`, `findAttr`, `attrValues`, `statusName`, `IppOp`, `IppStatus`.
- `IppClient({uri, fetch?, timeoutMs?, requestingUserName?})`: `getPrinterAttributes(requested?)`, `printJob({document,
  format, jobName, copies, media | mediaCol, printQuality, sides, printColorMode, …})`, `getJobAttributes(id)`,
  `cancelJob(id)`, `waitForJob(id)`, `request(op, groups, data)`. Throws `IppError {code: ipp-status|http|timeout|network|parse,
  status, statusName, retryable}`; retries with IPP/1.1 if a printer rejects 2.0. `ippUriToHttp`, `toIppUri`.
- `chooseFormat(attrs, {preferDpi=300, prefer?})` → `{format: 'image/pwg-raster'|'image/urf', dpi, reason}`.
- `parsePrinterStatus(attrs)` → state, reasons (with severity), markers/toner %, `tonerLow`, `mediaEmpty`, `mediaJam`,
  `doorOpen`, `summary` ("Ready", "Out of paper", "Toner low (8%)"…), media supported/ready, margins from
  `media-*-margin-supported` or `media-col-database`. Also `parseUrfSupported`, `parseMediaName`, `mediaSupported`,
  `mediaColAttr`, `jobStateName`.
- `encodeDocument(pages, {format, dpi, media, …})`, `printPages(client, pages, {format, dpi, template, copies, …})`.

### CSV (`csv.ts`)
`parseCsv(text, {delimiter?})` (RFC 4180: quotes, `""`, embedded newlines, CRLF/LF/CR, BOM, `, ; \t |` autodetect,
lenient with warnings), `guessMapping(headers)` (First Name/firstname/Name→split, Company/Organisation,
Designation/Title, Category/Ticket Type, Email, Phone/Mobile, ID/Code/Registration No…), `splitFullName`,
`mapRows(rows, mapping)`, `importAttendeesCsv(text)` (generated codes, duplicates, unmapped columns → `extra`).

### FakeIppPrinter (`@orbit/badge-core/node`)
```ts
const p = await FakeIppPrinter.start({ port: 7391, formats: 'both' | 'pwg' | 'urf', outDir: './virtual-printer', processingMs: 1500 });
p.uri; p.jobs /* decoded GrayBitmap pages, request attributes */;
p.setBusy(1); p.setMediaEmpty(true); p.setTonerLevel(7); p.setAcceptingJobs(false); p.failNextPrintJob(0x0500);
await p.close();
```
Emulates a Pantum BP2310 attribute set (Get-Printer-Attributes incl. media-col-database, markers, urf-supported,
pwg-raster-document-resolution-supported), Print-Job / Validate-Job (decodes PWG/URF, auto-detects octet-stream,
writes PNGs), Get-Job-Attributes, Get-Jobs, Cancel-Job, and a GET status page. CLI: `npm run fake-printer -- --port 7391`.

## Scripts
- `npm test` — vitest (130 tests: rasterizer, QR scanned back with jsQR from rendered badges, PWG/URF/PNG roundtrips,
  IPP roundtrip incl. collections, end-to-end Print-Job against the fake printer in all three format modes, errors,
  chooseFormat, auto-fit, CSV edge cases, isomorphism guard, render benchmark).
- `npm run typecheck`
- `npm run preview` — PNG previews of every template to `orbit/docs/badges/`.
- `npm run bench -- 300 20` — render/encode timings per template.

## Performance (Node 22, x86 Xeon 2.1 GHz, 1 core)
A6 @300 dpi (1240×1748): **render ≈ 15–18 ms, PWG encode ≈ 8–12 ms (~80 KiB)**. A4 4-up @300 dpi: render ≈ 15 ms,
encode ≈ 25 ms. Expect ~3–5× slower on the Snapdragon 625 tablet — still far inside the 400 ms budget.
