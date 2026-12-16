# Pantum BP2300 / BP2310 series — USB page language ("PL")

What the printer receives on its USB bulk-OUT pipe, as observed **black-box**: the official Linux CUPS
filter for this series (`pt2500Filter`, driver V1.1.167 for the BP2300 series and the same filter in
the universal driver V1.1.186, x86-64 only) was run in a container on CUPS rasters that we generated,
and its output bytes were compared. Pantum binaries were only executed, never disassembled. All hex
below is output for **our own test pages** (the fixtures in `test/fixtures/`).

The encoder in `src/pantum.ts` reproduces the filter's output **byte for byte** (see
[Verification](#verification)), so every field below is at least "matches the official driver";
the confidence column says how well we understand what the *printer* does with it.

Confidence: **high** = value and meaning proven by many controlled variations; **medium** = value
proven, meaning inferred; **low** = constant we copy without knowing its meaning.

## 1. Job envelope

```
1B 25 2D 31 32 33 34 35 58  "@PJL" CR LF             ESC%-12345X@PJL
"@PJL JOBTIME=40:09:16:12:2026" CR LF                 minute:hour:day:month:year, local time
"@PJL JOBOWNER=vm" CR LF                              filter sends the host name
"@PJL ENTER LANGUAGE=PL" CR LF
<binary records …>
1B 25 2D 31 32 33 34 35 58 "@PJL" CR LF "@PJL EOJ" CR LF 1B 25 2D 31 32 33 34 35 58 CR LF
```

| Item | Confidence | Notes |
|---|---|---|
| UEL + `ENTER LANGUAGE=PL` + EOJ trailer | high | constant in every job |
| `JOBTIME` | high (format) | field order minute:hour:day:month:year, zero-padded 2 digits, year 4 digits. Printer probably only logs it. |
| `JOBOWNER` | high (format) | free text; the filter writes `gethostname()`. We default to `orbit` (sanitised to printable ASCII, ≤ 64 chars). Cosmetic. |

## 2. Record framing

Every binary record is

```
0B  LEN  CMD  payload[LEN-4]  SUM
```

* `LEN` (1 byte) = total record length including `0B`, `LEN`, `CMD` and `SUM`.
* `SUM` makes the sum of **all** bytes of the record ≡ 0 (mod 256). Example `0B 05 1F 00 D1`:
  0x0B+0x05+0x1F+0x00+0xD1 = 0x100.
* Multi-byte integers are **little-endian**.
* Most records are preceded by a two-byte `00 00` separator (exact placement in §3).
* Band records (`1A`) are followed by raw JBIG data that is **not** counted in `LEN`/`SUM`.

Confidence: high (all 66 official fixture jobs parse with `src/decode.ts`, which throws on any bad
checksum, with zero unknown bytes; the 1,300 random official jobs are byte-identical to our output).

## 3. Record sequence

```
00 00 [1F]  00 00 [11]  00 00 [15]                         job header
per page:
  00 00 [12]  00 00 [13]  00 00 [19]  00 00 [0C]           page header
  [1A]+JBIG  [1A]+JBIG  …                                  one per 256-row band, no separators
  00 00 [18]                                               end of page
[17]                                                       end of job (directly after the last [18])
```

Hex of `a4-square` (A4, Plain, density 2, 1 copy, one black square), offsets in hex:

```
000058  00 00 0b 05 1f 00 d1                              [1F] 00
00005f  00 00 0b 09 11 10 01 00 00 00 ca                  [11] 10 01 00 00 00
00006a  00 00 0b 05 15 02 d9                              [15] density 2
000071  00 00 0b 12 12 01 00 3c 3c 00 00 01 00 00 00 00 00 01 00 56
                                                          [12] paper 01=A4, media 00, 3c 3c, heavy 00, 00,
                                                               copies 0001, 00000000, page 0001
000087  00 00 0b 0c 13 00 00 00 00 00 00 00 00 d6         [13] not custom (all zero)
000095  00 00 0b 07 19 37 0a 00 94                        [19] dot count digits 37 0a 00
00009e  00 00 0b 12 0c 00 20 80 12 7c 1a 00 00 00 00 00 00 00 00 8f
                                                          [0C] 00 20, width 0x1280=4736, height 0x1a7c=6780
0000b2  0b 30 1a 00 00 01 00 80 12 00 00 00 01 00 00 00 01 00 00 00 00 03 58
        02 00 00 00 02 00 00 00 00 00 00 00 00 00 00 00 03 00 00 00 00 00 00 00 b4
0000e2  ff 02                                             JBIG data of band 0 (all white → 2 bytes)
0000e4  0b 30 1a … (band 1, y0 = 256) …
…
00061d  00 00 0b 04 18 d9  0b 04 17 da                    [18] end of page, [17] end of job
000627  1b 25 2d 31 32 33 34 35 58 …                      PJL trailer
```

Page 2 of `two-pages` starts right after page 1's `[18]`: `00 00 0b 04 18 d9 00 00 0b 12 12 01 00 3c 3c 00 00 01 00 00 00 00 00 02 00 55`
(page number 2). The job header records are **not** repeated per page.

### 3.1 Job header

| Rec | Payload | Meaning | Confidence |
|---|---|---|---|
| `1F` | `00` | constant | low (meaning unknown; never changed under any option) |
| `11` | `10 01 00 00 00` | constant | low (could be resolution/version; 600 dpi is the only resolution) |
| `15` | 1 byte | print density: 0 lighter, 2 normal, 4 darker. Toner save ⇒ 0. | high (value); the filter also passes 1/3 through unchanged, untested on a printer |

### 3.2 Page record `12` (14-byte payload)

| Off | Size | Meaning | Confidence |
|---|---|---|---|
| 0 | 1 | paper-size code (table §5; 0 = custom) | high |
| 1 | 1 | media type: Plain 0, Thick 1, Envelope 2, Transparency 3, Cardstock 4, Tissue 5, Label 6 | high (value = PPD `cupsMediaType`) |
| 2 | 2 | `3C 3C` constant | low |
| 4 | 1 | "heavy media" flag: 1 for Thick, Envelope, Transparency, Cardstock, Label; 0 for Plain, Tissue | high (value), medium (meaning: fuser/speed mode) |
| 5 | 1 | `00` | low |
| 6 | 2 | copies (u16) — the printer makes the copies; the filter does not repeat page data | high |
| 8 | 4 | `00 00 00 00` | low (manual-duplex variants were not used) |
| 12 | 2 | page number, 1-based (u16) | high |

Example `media-Thick` (A6): `0b 12 12 13 01 3c 3c 01 00 01 00 00 00 00 00 01 00 42` → paper 0x13 (A6), media 1, heavy 1.

### 3.3 Custom-size record `13` (8-byte payload)

All zero for coded paper sizes. For custom sizes (paper code 0):
`pageW_px u16, pageH_px u16, rasterW u16, rasterH u16`, where `pageX_px = floor(pt × 600 / 72)` of the
integer point size and raster W/H are as in `[0C]`.

Example `custom-100x150` (100 × 150 mm → 283 × 425 pt): `0b 0c 13 36 09 d5 0d 60 08 f0 0c 51` →
page 2358 × 3541 px, raster 2144 × 3312. Confidence: high.

### 3.4 Dot-count record `19` (3-byte payload)

`v = floor(black_pixels / 1000)` written as three base-64 digits: `b0 = v & 63`, `b1 = (v >> 6) & 63`,
`b2 = v >> 12`. Example `a4-square`: `37 0a 00` → 55 + 10·64 = 695 → 695,xxx black dots. Counted on
the final 1-bit raster (after halftoning, rotation, negative). Confidence: high (value);
meaning medium — presumably toner-usage accounting.

### 3.5 Raster header `0C` (14-byte payload)

`00 20, width u16, height u16, 00 × 8`. Width is always a multiple of 32 (bytes per row = width/8).
`00 20` constant (low; possibly "1 bpp / 32-bit alignment"). Width/height: high.

### 3.6 Band record `1A` (44-byte payload) + data

The first 20 bytes are exactly a JBIG1 BIH (bi-level image header) with its 32-bit fields
little-endian instead of big-endian.

| Off | Size | Value | Meaning | Confidence |
|---|---|---|---|---|
| 0 | 4 | `00 00 01 00` | BIH DL = 0, D = 0, P = 1 plane, fill 0 | high |
| 4 | 4 | raster width | BIH XD | high |
| 8 | 4 | rows in this band (256, last band the remainder) | BIH YD | high |
| 12 | 4 | same rows | BIH L0 (one stripe per band) | high |
| 16 | 4 | `00 00 03 58` | BIH MX = 0, MY = 0, order = 0x03 (ILEAVE\|SMID), options = 0x58 (LRLTWO\|TPDON\|TPBON) | high |
| 20 | 4 | data length N | | high |
| 24 | 4 | data length N (again) | | high |
| 28 | 4 | 0 | | low |
| 32 | 4 | first row of the band (0, 256, 512, …) | | high |
| 36 | 4 | 3 | | low |
| 40 | 4 | 0 | | low |

Followed by **N bytes of JBIG1 (ITU-T T.82) stripe data**: one band = one complete single-layer
JBIG image *without* the 20-byte BIH (its fields are the LE values above): 1 plane, 1 resolution layer,
2-line template (`LRLTWO`), typical prediction on (`TPBON`; `TPDON` is set but meaningless with one
layer), no AT pixel moves (`MX = 0`), the whole band as one stripe, terminated by `ESC SDNORM` (`FF 02`). An all-white
band is just `FF 02`.

`jbig-kit`'s `pbmtojbg -q -s <rows> -m 0 -p 88 -o 3` produces the identical stripe data (verified on
every band of our test pages, and our own QM coder in `src/qm.ts`/`src/jbig.ts` is cross-checked
against 60 `pbmtojbg` references in `test/fixtures/jbig-kit.json`). Confidence: high.

## 4. Image pipeline of the official filter (what our encoder reproduces)

1. **Geometry** depends only on the integer page size in points from the CUPS raster header
   (`PageSize[2]`). An exact match with a coded named size uses the driver's raster table (§5).
   Anything else is a custom size (code 0):
   * `W = ceil32(floor(ptW × 600/72 − 2 × 14.17 × 600/72))`
   * `H = ceil8 (floor(ptH × 600/72 − 2 × 14.17 × 600/72))`

   (validated for every width 150–699 pt and height 300–1099 pt). The PPD allows custom sizes of
   212–618 × 419–1021 pt (74.8–218 × 147.8–360 mm); smaller sizes are outside the printer's spec.
2. **Placement** of the CUPS raster (printable area, 5 mm = 14.17 pt hardware margin on every edge)
   into the W × H printer raster: rows top-aligned and cut/padded white at the bottom; a narrower
   raster is left-aligned and padded white on the right; a *wider* raster is centre-cropped,
   starting at column `floor((rasterW − W)/2)`.
3. **ImageRotation** rotates the 8-bit gray canvas by 180° inside W × H.
4. **Halftone** (8-bit gray → 1 bit): fixed 16 × 16 threshold matrix anchored at the printer raster's
   top-left pixel; black iff `gray < T[y mod 16][x mod 16]` (`SCREEN_16` in `src/halftone.ts`).
   Gray 0 is always black, 255 always white → bilevel artwork passes unchanged. The screen does not
   change with Density or Toner Save (those are only the `[15]` byte). Measured on uniform pages for
   all 256 gray levels and validated on full pages of random gray: zero differing pixels.
5. **NegativePrint** inverts the final bits, including the white padding (which becomes black).
6. **Copies** from the raster header (`NumCopies`) go into each page record; the filter never
   repeats page data, also when Collate is on (CUPS hands collated multi-page jobs to the filter as
   the same per-page copies). Blank pages are sent as normal pages.
7. Media type comes from the raster header (`cupsMediaType`); density, toner mode, rotation and
   negative come from the job options.

Confidence of 1–7: high (every rule is exercised by the differential test matrix).

## 5. Paper-size codes and raster sizes (600 dpi)

| PPD name | Code | Page (pt) | Raster W × H |
|---|---|---|---|
| A4 | 0x01 | 595 × 842 | 4736 × 6780 |
| Letter | 0x02 | 612 × 792 | 4864 × 6364 |
| Legal | 0x04 | 612 × 1008 | 4864 × 8164 |
| B5 (JIS 182 × 257) | 0x05 | 516 × 729 | 4064 × 5835 |
| EnvMonarch | 0x06 | 279 × 540 | 2112 × 4264 |
| EnvDL | 0x07 | 312 × 624 | 2368 × 4961 |
| EnvC5 | 0x08 | 459 × 649 | 3616 × 5174 |
| Com10Envelope | 0x09 | 297 × 684 | 2240 × 5464 |
| A5 | 0x0B | 420 × 595 | 3264 × 4736 |
| Postcard (100 × 148) | 0x0C | 283 × 420 | 2144 × 3260 |
| 16K | 0x0E | 524 × 737 | 4160 × 5906 |
| Big16K | 0x0F | 553 × 765 | 4384 × 6142 |
| 32K | 0x10 | 369 × 524 | 2848 × 4134 |
| Big32K | 0x11 | 383 × 553 | 2976 × 4371 |
| A6 | 0x13 | 298 × 420 | 2272 × 3260 |
| ISOB5 (176 × 250) | 0x14 | 499 × 709 | 3936 × 5670 |
| Executive | 0x15 | 522 × 756 | 4128 × 6064 |
| Folio | 0x16 | 612 × 936 | 4864 × 7560 |
| Statement | 0x18 | 396 × 612 | 3072 × 4864 |
| EnvC6 | 0x19 | 323 × 459 | 2464 × 3591 |
| ZL | 0x1A | 340 × 652 | 2624 × 5197 |
| B6 | 0x1C | 354 × 499 | 2720 × 3922 |
| Oficio, JapanesePostcard (148 × 200), Yougata4, Younaga3, Nagagata3, Yougata2 | 0 | — | sent as custom sizes |

Gaps (0x03, 0x0A, 0x0D, 0x12, 0x17, 0x1B) are not reachable from this PPD. Several raster heights are
not derivable from the page size (e.g. A5 4736 rows), hence a table. Confidence: high.

## 6. Not covered

* **Manual duplex**: the PPD's manual duplex inserts an extra `[1B]` record between pages and
  re-orders pages. Not implemented (not needed for badges).
* **1200 dpi**: commented out in the PPD; not available in the stream we observed.
* **Density 1 and 3**: the filter passes them through; the PPD offers only 0/2/4. Unverified on a printer.
* **Printer → host status**: the stream is one-way. Paper-out/jam/cover-open are only visible through
  the USB printer-class `GET_PORT_STATUS` byte (paper-empty / selected / not-error bits) or the
  printer's panel. No bidirectional PJL status was observed from the filter.
* **Tray selection**: no field exists; the PPD has no `InputSlot`. The printer feeds from the manual
  slot when a sheet is there, otherwise from the tray (per the BP2300-series manual; not verified).

## Verification

Run inside the driver package (`badges/driver`):

| Check | Command | Result |
|---|---|---|
| 66 fixture jobs (official filter outputs for our bitmaps), byte-identical | `npx vitest run test/differential.test.ts` | 66 / 66 |
| Same 66 cases re-run live against the installed filter | `npx vitest run test/official-live.test.ts` | 66 / 66 (skipped when the filter is absent) |
| Random matrix (sizes, custom sizes, media, density, toner save, copies, rotation, negative, 1–3 pages, gray/bilevel, raster larger/smaller/wider) | `npx tsx scripts/differential.ts 300 1` / `… 1000 2` | 300 / 300, 1000 / 1000 |
| Full CUPS chain (PDF → Ghostscript raster → filter vs. our encoder on the same raster) | `npx tsx scripts/differential.ts --chain <file.pdf> [opts…]` | 16 / 16 (2 PDFs × 8 option sets) |
| JBIG coder vs. jbig-kit `pbmtojbg` | `npx vitest run test/jbig.test.ts` | 60 / 60 |

The stream has **not yet been sent to a real BP2310**; see README.md for the first-print procedure.
