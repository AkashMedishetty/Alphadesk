# Orbit OS — design and build guide (read before changing anything)

Orbit OS is the native tablet OS for PurpleHat Events (PhE), Qt Quick/QML on a Lenovo TB-8704X
(Snapdragon 625, Adreno 506, 960×600 logical landscape / 600×960 portrait at 2×, touch only).
Source: `orbit/native`. Style frames: `docs/style-frames-day.png`, `docs/style-frames-night.png`.

## Brand rules (binding — from `brand/BRIEF.md` and the PurpleHat taste system)
- Colour: Warm White `#F4F1EB` ground (~70%), Violet `#2A0D6E` structure (~20%), Electric Blue
  `#2563EB` the spark (~10%: dots, live, selection, focus), Night Ink `#1A1033` text. Use the
  tokens in `qml/Theme.qml` only (`Theme.bg/bg2/surface/surface2/surface3/line/line2/text/text2/
  text3/strong/strongInk/accent/accentSoft/urgent/warn/success…`) — never hard-coded colours.
  Night ink (dark) must work too: test both (`!theme:dark`).
- Flat only: no gradients, glows, soft blurs, drop shadows, neon, glass. Depth = lighter surface +
  1 px hairline (`Card`).
- Shapes from the mark: round-capped monolines, capsules, dots. Buttons/chips are capsules (`Btn`,
  `Chip`), toggles are `brand/Toggle` (a capsule holding a dot), sliders are `brand/LineSlider`,
  working indicators are `brand/DotLoader`, statuses are `Pill` with a `Dot`.
- Type: DM Sans (`Theme.sans`; weights Normal/Medium only, titles Medium with negative tracking:
  `ScreenHead`), DM Mono caps for production labels (`brand/MonoLabel`: times, cues, counts,
  section heads via `SectionHead`). Sentence case everywhere else.
- Logo: only `brand/PheMark` (animated, from the kit) or the SVGs in `brand/svg`. Never redraw.
- Voice: calm stage manager. Short declarative lines, real numbers, no exclamation marks, no emoji,
  never "seamless, world-class, bespoke, leverage, elevate, truly, incredibly". Empty states are
  one plain line ("No notes yet."). Buttons say what happens ("Add reminder", "Start session").
- Motion: quick out, small overshoot, settle (`Theme.easeOut` = OutQuint, OutBack for landings;
  `Theme.fast/med/slow`). Entrances via `brand/Reveal`. The dots are the animation device.
- Touch targets ≥ 44 px (pad hit areas with MouseArea margins). Icons: `Icon` (stroke 2, round).

## Layout rules
- Every screen must work at 960×600, 600×960 (portrait) and as half of a split view (down to
  ~460×600 and 600×470). Use `width`/`height` of your root, never the window. `Sys.portrait` is
  true in portrait. Prefer `Screen` (scrolling column with tablet padding) and `Card` lists.
- Apps live in `qml/apps/<Name>App.qml`; the root may expose `function back()` returning true when
  it handled Back (inner navigation). Launch arguments: `Sys.appArgs[<id>]` (e.g. `{path, kind}`
  from `Sys.openFile(path)`); read it in `Component.onCompleted` and when `Sys.appArgs` changes.
- Shared state: `Store` (hub data, REST `Store.api`, device service `Store.device`, toasts
  `Store.toast`), `Sys` (apps, scenes, open/openFile/installApp, orientation, split view),
  `Native` (load/save key-value state, env, manifests), `Files` (file ops under $HOME and /media),
  `ShellProcess` (run commands). Don't add new singletons without a reason.

## Build and test
- Build: `cmake -S orbit/native -B /tmp/<you>-build -G Ninja -Wno-dev && ninja -C /tmp/<you>-build`
  (Qt 6.4 here; the tablet runs Alpine edge Qt 6.10 — use only APIs that exist in 6.4).
- Screens: `orbit/native/tools/shots.sh /tmp/<you>-build /tmp/<you>-shots "!app:files,!theme:dark" 960x600`
  then look at the PNGs (also try `600x960`, and `!app:notes,!split:<your app>` for split view).
  The demo hub runs on 127.0.0.1:8787 (do not stop it); Xvfb runs on :9.
- Commit on your own branch with a clear message; do not push; do not edit files owned by another
  workstream unless your brief says so (shared files: keep edits small and additive).
