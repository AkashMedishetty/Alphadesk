# Documents on Orbit OS

The Documents app (`qml/apps/DocsApp.qml`) is Orbit's own offline office reader: PDF, spreadsheets,
Word documents, presentations and text, with light editing where it is cheap to get right. It is
native Qt Quick + C++, free, has no ads and no accounts, and opens a file in well under a second
on the tablet. It is not a full office suite; for full-fidelity editing see
[OnlyOffice](#full-fidelity-editing-onlyoffice-desktop-editors-optional) at the end.

## How it is built

| Piece | Where | What |
|---|---|---|
| Library + viewers | `qml/apps/DocsApp.qml`, `qml/apps/docs/Docs*.qml` | Library home, one viewer per kind, presenter mode |
| `Docs` singleton | `src/docs.h/.cpp` | Poppler PDF, the `docs` image provider, text read/write, clipboard |
| `Ooxml` readers | `src/ooxml.h/.cpp` | `.docx` and `.pptx` → plain data that QML lays out |
| `SheetModel` | `src/sheetmodel.h/.cpp` | `.xlsx` (QXlsx) and `.csv` as a table model; formula evaluator; save |
| QXlsx 1.5.1 (MIT) | `third_party/QXlsx` | Vendored unchanged, built static by `qxlsx.cmake` |
| Samples | `tools/samples/make_samples.py` | A PDF, an `.xlsx`, a `.csv`, a `.docx`, a `.pptx`, a `.txt` |

- Files reach the app through `Sys.openFile(path)` (Files app, Mail attachments…), which sets
  `Sys.appArgs.docs = { path, kind }`, or from the library. Recent files are kept in the
  `docs.recent` key (`Native.save`), at most 24.
- Pages and pictures are pulled on demand through `image://docs/…` (see `docs.h`): PDF pages are
  rendered by Poppler at the size QML asks for (view width × zoom × device pixel ratio, in 256 px
  steps so pinching does not re-render every frame), pictures inside `.docx`/`.pptx` are read
  straight out of the zip. Nothing is converted or cached on disk.
- Zip reading uses Qt's private `QZipReader` (the same one QXlsx uses), so there is no extra zip
  library.

## Packages

| | Debian / Ubuntu (dev box) | Alpine edge (tablet image) |
|---|---|---|
| Runtime | `libpoppler-qt6-3t64` | **`poppler-qt6`** (pulls `poppler`) |
| Build | `libpoppler-qt6-dev`, `qt6-base-private-dev` | **`poppler-qt6-dev`**, **`qt6-qtbase-private-dev`** |

Qt Xml (in `qt6-qtbase`) and QtQuick.Shapes (in `qt6-qtdeclarative`) are already in the image.
Package names were checked against the Alpine aports tree (`community/poppler-qt` builds
`poppler-qt6`/`poppler-qt6-dev`; `community/qt6-qtbase` has the `-private-dev` subpackage).
Poppler is optional at build time: without it the app builds and says "PDF support is not
installed on this tablet (poppler-qt6)." when a PDF is opened. QXlsx needs the Qt GUI private
headers; on Qt ≥ 6.9 (the tablet runs 6.12) these come as the `Qt6::GuiPrivate` package, which
`CMakeLists.txt` finds when the target is not already defined (Qt 6.4).

## What works

### Library
Recent documents (PDF first pages as thumbnails), places (Documents, Downloads, each USB drive
under `/media`), every document found under Documents, Downloads and Desktop, filter chips by
kind with counts, a name filter, and a folder browser (Back goes up a folder).

### PDF (Poppler)
- Continuous vertical scroll; page fits the width (max 860 px); hairline paper on the warm ground.
- Zoom: pinch (focal point stays put), double-tap (100 % ↔ 220 %), − / + in the page capsule;
  1×–5×. A quick 240 px layer shows while the sharp page renders.
- Page thumbnails: a rail beside the pages when the view is ≥ 760 px wide, a grid over them
  when narrow. Page capsule "PAGE 3 / 12"; tap it to jump to a page.
- Search (case-insensitive) with highlights, "1 / 5" and previous / next.
- Copy this page's text, copy all text, Send to Orbit.
- Gaps: no text selection, no annotations or forms, no outline/bookmarks panel, no
  password prompt (locked PDFs say so), search runs on the UI thread (fine for hundreds of
  pages; a 2 000-page manual will pause for a moment).

### Spreadsheets (.xlsx via QXlsx, .csv/.tsv)
- Sheet tabs (capsules), column letters and row numbers always visible, and the file's own frozen
  panes (`<pane state="frozen">`, read separately because QXlsx does not) — dropped on screens
  where they would take most of the width or height (split view).
- Column widths, hidden columns and row heights from the file; bold / italic / underline,
  alignment, coloured text and fills (fills drawn softly so they read in day and night).
- Number formats: General, fixed decimals, thousands separators, percent, currency symbols
  (`$ ₹ € £ ¥` and `[$₹-4009]`-style), scientific, negatives in parentheses, dates and times.
- Formulas show Excel's cached results. A small evaluator fills formulas that have no cached value
  and recalculates after an edit: `+ − × ÷ ^ & %`, comparisons, ranges, `Sheet!A1` and
  `'My sheet'!A1:B4`, `SUM AVERAGE MIN MAX COUNT COUNTA PRODUCT ROUND ROUNDUP ROUNDDOWN ABS INT
  MOD SQRT IF AND OR NOT CONCAT(ENATE) LEN UPPER LOWER TRIM`. Anything else keeps its cached value.
- Editing: tap a cell (the edit line shows `B3` and the value or `=formula`), tap again or type to
  edit, Enter commits and moves down; Add row; Save writes back to the same file (QXlsx keeps the
  styles; formulas are written with their recalculated results). CSV saves as CSV. Leaving with
  unsaved edits asks "Save changes to …?". Copy the sheet as text, Send to Orbit.
- Gaps: `.xls` and `.ods` are not read (they say so); charts, images, comments, conditional
  formatting and data validation are not shown; merged cells show as separate cells; QXlsx does
  not write frozen panes back, and other parts it does not model (charts, pivot tables, macros)
  can be lost on save — the app saves in place, so keep a copy of complex workbooks; shared
  formulas show cached values only; no insert/delete of rows in the middle, no sort/filter.

### Word (.docx)
- A reading column (max 720 px): title / headings 1–6 / subtitle from the document's styles
  (style names and outline levels, following `basedOn`), paragraphs with bold, italic, underline,
  strike-through, superscript/subscript, colours worth keeping, relative font sizes, alignment,
  quotes, hyperlinks (tap copies the link), monospaced runs.
- Lists from `numbering.xml`: bullets and numbering (decimal, letters, roman, multi-level
  `1.2.`), also when the list comes from the paragraph style (`List Bullet`, `List Number`).
- Tables with column widths, column spans, vertical merges, header rows, shading; pictures
  (PNG, JPEG, GIF, BMP; WebP with `qt6-qtimageformats`) at their size; page breaks as a quiet "PAGE BREAK" rule.
- Text size A− / A+ (saved), Copy text, Send to Orbit (`Sys.open("work"); Store.ask(text)`).
- Gaps: no editing; `.doc`, `.odt` and `.rtf` are not read; headers/footers, footnotes,
  comments, text boxes, shapes, charts, equations, EMF/WMF pictures (a placeholder says so),
  columns and exact page layout are not shown; fonts are DM Sans / DM Mono.

### Presentations (.pptx)
- Slides drawn at their aspect ratio from `ppt/slides/slideN.xml` with layout and master
  inheritance: placeholder positions, text styles (sizes, colours, bold/italic, alignment,
  bullets and indents, `normAutofit` font scale, insets, anchoring), theme colours with
  `lumMod/lumOff/tint/shade/alpha`, master and layout decoration, backgrounds (solid, picture,
  first stop of a gradient), rectangles, rounded rectangles, ellipses, lines and connectors,
  `p:style` fills, pictures, groups (child transforms), rotation, tables (theme accent styling),
  chart / diagram placeholders, hidden slides, speaker notes.
- Viewer: filmstrip (a rail when wide, a strip below when narrow), swipe on the slide, "SLIDE 2 /
  4" capsule, notes under the slide in portrait, slide sorter grid, Copy slide text, Send to Orbit.
- Presenter mode (night ink): tap the right two thirds / swipe left for next, left third / swipe
  right for previous, arrow keys and Space on a keyboard; hold to point — the blue brand dot
  follows the finger (or turn on "Laser" to point with every touch); "SLIDE 3 / 12", clock and
  elapsed time; next slide and notes beside the slide when ≥ 760 px wide, under it in portrait;
  progress dots. Hidden slides are skipped. "End" returns to the slide you ended on.
- Gaps: no editing; `.ppt`, `.odp` and Keynote are not read; other preset shapes draw as
  rectangles; gradients are flattened to their first stop (the brand is flat anyway); no
  animations or transitions, no video/audio, no charts or SmartArt (a labelled placeholder),
  no EMF/WMF; picture cropping (`srcRect`) is ignored; theme fonts are DM Sans.

### Text
View and edit `.txt .md .json .log .conf .ini .yaml .sh .js .ts .py .qml .xml` (up to 4 MB);
code-like files in DM Mono. Copy, Send to Orbit, Save, and "Save changes?" on leaving.

## Layout, brand, Back
Every view was checked at 960×600, 600×960 and as the right half of a split view, in day and night
ink. Toolbars are `DocsBar` (back capsule, title, mono meta line such as "PDF · 3 PAGES"); counters
are DM Mono capsules; targets are ≥ 44 px. Back closes, in order: menus and dialogs, search,
thumbnails, zoom, the sorter, presenter mode, then the file (asking to save edits), then folders
in the library. Slide and PDF content keep their own colours; everything else uses `Theme`.

## Testing
```sh
python3 orbit/native/tools/samples/make_samples.py     # pip install python-docx python-pptx xlsxwriter reportlab pillow
cp orbit/native/tools/samples/*.{pdf,xlsx,docx,pptx,txt} ~/Documents/
cmake -S orbit/native -B /tmp/docs-build -G Ninja -Wno-dev && ninja -C /tmp/docs-build
orbit/native/tools/shots.sh /tmp/docs-build /tmp/docs-shots "!app:docs,!open:$HOME/Documents/run-of-show.pdf" 960x600
ORBIT_DOCS_TEST="slide:3;present;laser" orbit/native/tools/shots.sh /tmp/docs-build /tmp/docs-shots "!app:docs,!open:$HOME/Documents/client-pitch.pptx"
```
`!open:<path>` (in `Main.qml`'s shot runner) opens a file like `Sys.openFile`. `ORBIT_DOCS_TEST`
hands `;`-separated commands to the open viewer: PDF `thumbs`, `find:<text>`, `zoom:<x>`,
`page:<n>`, `jump`; Sheets `cell:<row>,<col>`, `set:<text>`, `sheet:<i>`, `save`, `focus`; Word
`scroll:<px>`, `menu`; Slides `slide:<n>`, `sorter`, `present`, `laser`.

## Full-fidelity editing: OnlyOffice Desktop Editors (optional)

When someone needs to *edit* a real-world `.docx/.xlsx/.pptx` with exact layout, track changes,
comments or charts, the realistic free option is **ONLYOFFICE Desktop Editors** (AGPL-3.0, no
ads, no account needed, works offline, OOXML-native). Findings (checked December 2026 against
GitHub — `ONLYOFFICE/DesktopEditors` tags and the v10.0.0 release assets — and its source):

- **Version**: v10.0.0 is the latest tag (released 13 October; "a fully rebuilt app").
- **arm64 Linux builds exist** as official release assets: `onlyoffice-desktopeditors_arm64.deb`
  (260 MB), `onlyoffice-desktopeditors.aarch64.rpm` (272 MB), `DesktopEditors-arm64.AppImage`
  (398 MB), `onlyoffice-desktopeditors-aarch64.tar.xz` (275 MB), plus an optional
  `addon-linux-aarch64.zip` (118 MB, the AI tools add-on — not needed).
- **Wayland: X11 only.** `desktop-apps/win-linux/src/main.cpp` sets `QT_QPA_PLATFORM=xcb`,
  `GDK_BACKEND=x11` and `QT_SCALE_FACTOR=1` on Linux, and the app uses Qt 5 `x11extras`/xcb
  directly; the editors themselves are a Chromium (CEF) web app. Under sway it runs through
  **XWayland**, so the image needs `xwayland` and sway's `xwayland enable`. Touch arrives as
  emulated mouse input (no pinch-zoom), the on-screen keyboard is X11-side (Orbit's keyboard
  will not reach it unless it types through XWayland), and the forced scale factor of 1 means its
  own interface-scaling setting (up to 200 %) has to be used on the 2× panel.
- **glibc vs musl**: every Linux build links against glibc. Alpine is musl, so the tarball, deb
  and AppImage will not run directly (`gcompat` is not enough for CEF). Options: Flatpak
  (`org.onlyoffice.desktopeditors` on Flathub; check that it publishes aarch64 before relying
  on it — Flathub could not be reached from here) or a small Debian arm64 chroot/container that
  shares the XWayland socket.
- **Weight**: ≈ 260–400 MB download, ≈ 0.8–1 GB installed (plus the Flatpak runtime if that
  route is used), and a Chromium process tree using roughly 400–700 MB RAM with one document
  open. On the TB-8704X (Snapdragon 625, 3–4 GB RAM) it is usable but slow to start (several
  seconds) and heavy next to Orbit, WhatsApp and the browser.
- **How it would fit**: as an optional external app, not a dependency. Register it like other
  external apps (an `orbit-device` target launched as a Wayland/XWayland window, e.g.
  `{ id: "onlyoffice", kind: "external", target: "onlyoffice" }`), and add an "Open in
  OnlyOffice" action to the Documents viewers that appears only when it is installed
  (`/usr/bin/onlyoffice-desktopeditors <path>` or `flatpak run … <path>`). Documents stays the
  fast default for reading, presenting and quick sheet edits; OnlyOffice is the "edit the real
  thing" escape hatch for the few files that need it.
