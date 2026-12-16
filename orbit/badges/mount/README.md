# Orbit badge kiosk mount: Lenovo Tab 4 8 Plus on a Pantum BP2310

This 3D-printable mount turns a **Lenovo Tab 4 8 Plus (TB-8704F/X)** and a **Pantum BP2310 (USB-only)** into one
compact check-in kiosk. The tablet sits on a short mast beside the printer at standing height, tilted towards the
attendee. Nothing touches the top of the printer, its front or its vents. The printer's own weight holds the mount down,
so there is no drilling and no glue, and it comes apart without tools.

![assembly](../../docs/mount/assembly_front.png)

| | |
|---|---|
| ![side](../../docs/mount/assembly_side.png) | ![plan](../../docs/mount/assembly_plan.png) |
| Side view: the screen is tilted 65°. The tablet centre is 380 mm above the desk, which is 1.13 m from the floor on a 75 cm table. | Plan view: the cradle stays **10 mm outside** the printer's footprint, so the output tray and top cover are untouched. |
| ![rear](../../docs/mount/assembly_rear.png) | ![portrait](../../docs/mount/assembly_portrait.png) |
| Rear view: the cables run in mast grooves and foot channels to the printer's USB-B port and to the charger. | Portrait variant: same foot, mast profile and head, with a different tray and bezel (re-exported mast length, see below). |

All geometry is in one parametric file, [`mount.scad`](mount.scad). Every dimension that I assumed is a named
parameter at the top of that file. To rebuild every STL, run all checks and re-render the PNGs, run `./build.sh`. It needs
OpenSCAD 2021.01 or newer, plus `xvfb-run` on a headless machine. You can pass overrides through to OpenSCAD, for
example `./build.sh -D pr_W=340 -D screen_angle=60`.

---

## 1. Placement: why a side mast with a "printer-weighted" foot

A laser printer has four zones that a mount must leave alone. All four are modelled as keep-out volumes, and
`part="clash"` checks the mount against them.

| Zone | Why it must stay clear | How this design respects it |
|---|---|---|
| **Top output tray + top cover** | Badges land face-down on top. The top cover lifts for toner and paper jams. | No part of the mount is above the printer footprint, in plan view (`pr_side_clear` = 10 mm). The lowest point of the cradle is 312 mm above the desk, against a printer top of about 181 mm. |
| **Front manual feed / paper tray** | Synthetic non-tear sheets are fed singly through the manual slot (see `../SPEC.md`), and the front cover folds down. | Nothing goes in front of the printer. The tongue under the printer starts 15 mm *behind* its front face. |
| **Side vents** (on at least one side) | The fan and fuser air need to flow. | The mast face is 22 mm from the side wall (`side_gap`). Within 15 mm of the wall the foot is under 24 mm tall. The caddy is shifted outward. The clash check keeps a 15 mm band clear from 25 mm up to the printer top. |
| **Rear: USB-B, power, fuser exhaust** | Heat, plus cable access. | Nothing behind the printer. The foot's cable channels end at the printer's rear line. |

I chose a **side-mounted mast** over a clamp on the printer walls for three reasons:

1. **There is no clamp surface.** The BP2300-series body is rounded plastic with seams, vents and a lifting cover, so a
   wall clamp would mark the case and could block the cover.
2. **The printer weight is the anchor.** A thin 3 mm **tongue** slides under the printer's two side feet. The printer
   (about 4.5–5 kg) then stands on it. Two TPU pads on a low brace rib press lightly on the side wall, so the foot
   cannot twist. To attach, slide the foot in sideways. To detach, lift the printer edge 3 mm and slide it out. Two
   3 mm **level pads** under the feet on the other side keep the printer level.
3. **Stability.** About 400 g of ballast (steel washers) goes in the **ballast bay** *in front of* the mast. With that,
   the centre of gravity is well ahead of the foot's rear edge. A tap on a 65° screen pushes back *and down*. At the
   default height, a deliberate 10 N jab gives a net tipping moment of about 3.0 N·m about the foot's rear edge. That
   is after the 0.5 N·m from the tap's downward component. The resisting moment is about 3.7 N·m: the printer corner
   load on the tongue (about 2.0 N·m), the ballast (about 0.7 N·m) and the mount and tablet themselves (about
   1.0 N·m). Normal capacitive taps are 1–3 N, so the margin is large. A hard shove should be absorbed by the desk
   edge or the attendee's other hand, not tested on purpose.

The tablet is offset sideways from the mast, away from the printer, by about 72 mm in landscape. The offset is computed
automatically so the cradle clears the printer by `pr_side_clear`. In landscape the tablet's USB-C end faces the mast
(`usb_end="auto"`), so the cable to the OTG adapter is short.

To mount on the **left** side, set `mount_side="left"` and print `foot_left.stl`. The other parts are the same, except
that the tray bolt pattern mirrors, so re-export the tray. Pick the side **without** the exhaust grille.

---

## 2. Assumed dimensions (all are parameters)

| Parameter | Value | Confidence | Basis |
|---|---|---|---|
| `tab_L × tab_W × tab_T` | 210 × 123 × 7.0 mm | high | Lenovo spec for the TB-8704F/X (209.8–210 × 123 × 7.0 mm, about 300 g) |
| `scr_L × scr_W` | 172.3 × 107.7 mm | high | 8.0" 16:10 panel (1920×1200). Assumed centred (`scr_off`) |
| Bezel widths | about 7.6 mm (long edges), about 19 mm (short edges) | medium | Derived from body minus panel |
| `fcam_pos` front camera | top bezel centre, 9.5 mm from the top edge | medium | Kept clear by a 13 mm window in every bezel (QR scanning) |
| USB-C | bottom edge, centred | medium-high | |
| 3.5 mm jack | top edge, centred | low | Only a clearance notch |
| Power key / volume rocker | right edge, centres 48 mm / 75 mm from the top | **low–medium** | The pin hole and wall relief are placed from these |
| Speakers | edge/rear, exact position unknown | low | Grille slots in both end walls plus a fully vented back |
| `rcam_pos` rear camera | about 13 mm from the top and from the right (front view) | low | A hole only; not needed by the kiosk |
| `pr_W × pr_D × pr_H` | 337 × 220 × 178 mm | medium | BP2300/P2500-class compact body. **Measure yours** |
| `pr_foot_inset_x/_y` | feet about 25 mm in from the sides, front and rear | low | The tongue covers 15–205 mm in depth and reaches 95 mm under the printer |
| Printer foot height | about 5 mm | low | Used only by the clash check |
| Printer mass | about 4.5–5 kg | medium | Anchors the foot |

### Measure these 6 things before printing

1. **Printer body:** width, depth and height (`pr_W`, `pr_D`, `pr_H`). Also note whether the side wall is flat for the
   bottom 25 mm, where the TPU pads touch it.
2. **Printer feet:** distance of each foot centre from the mount-side wall and from the front and rear (`pr_foot_inset_x`,
   `pr_foot_inset_y`). The tongue must reach past them; `tongue_reach` defaults to 95 mm. Check the tongue's central
   window (y 85–135 mm) does not land under a foot.
3. **Which side has the vent or exhaust grille, and at what height.** Mount on the other side (`mount_side`). If the vent
   starts below 25 mm, increase `side_gap`.
4. **Top cover:** open it fully and measure how far it swings *outside* the printer outline, if at all. Set
   `pr_side_clear` to at least that plus 5 mm.
5. **Tablet:** measure the exact length, width and thickness, plus the centre of the power key and volume rocker from
   the top edge (`pwr_from_top`, `vol_from_top`). Also measure the body of your **OTG adapter** (`caddy_box` defaults to
   62 × 26 mm inside, 49 mm deep) and the USB-C plug width (`usb_cut_w` = 16 mm).
6. **Ergonomics:** desk height (`table_h`) and the screen-centre height you want (`tablet_center_from_floor`, default
   1130 mm; use 1100–1300). Also the tilt (`screen_angle`, default 65°, 60–70° works). The mast length is recomputed
   and split into segments of 200 mm or less. Above about 1.25 m you get 3 segments and 2 couplers.

Print `cradle_tray` first: it is the quickest test of the tablet fit. If it is tight, increase `tol`; if it rattles,
decrease `tol` or use thicker felt.

---

## 3. Parts list

### Printed (PETG unless noted; about 0.7 kg in total, so one 1 kg spool)

| File (`stl/`) | Qty | Notes |
|---|---|---|
| `foot.stl` (or `foot_left.stl`) | 1 | Tongue, base, socket, ballast bay, cable spine, strap keepers, Kensington slot |
| `mast_segment_x2.stl` | 2 | 138.4 mm each for landscape at the default height |
| `mast_segment_portrait_x2.stl` | 2 | 123.0 mm each, **only** if you build portrait |
| `coupler.stl` | 1 | One per joint (`n_seg − 1`) |
| `head_65deg.stl` | 1 | Sleeve plus fixed 65° tilt plate. Reprint with `-D screen_angle=60` for another angle |
| `caddy.stl` | 1 | Slides on the mast; pocket for the OTG/charging adapter, with a thumb screw |
| `cradle_tray_landscape.stl` (or `_portrait`) | 1 | Vented back, standoffs, USB-C notch, power-key pin hole, 6 insert ears |
| `bezel_landscape.stl` (or `_portrait`) | 1 | Full screen visible; front camera window |
| `bezel_kiosk_landscape.stl` (or `_portrait`) | optional | Kiosk insert: covers 3 mm of the screen at the left and right (back gestures) and 4 mm at the bottom (home gesture) |
| `tpu_pad_x2.stl` | 2 | **TPU 95A**. Press-fit pins go into the brace rib |
| `level_pad_x2.stl` | 2 | Go under the printer's two feet on the far side |

### Hardware

| Item | Qty | Use |
|---|---|---|
| M3 heat-set inserts, M3 × 5.7 mm × 4.6 mm OD (hole 4.0 mm) | 11 | 6 tray ears, 4 head plate, 1 caddy |
| M3 × 8 countersunk, **tamper-proof (pin-Torx or pin-hex)** | 6 | Bezel to tray (anti-theft) |
| M3 × 8 countersunk | 4 | Tray to head plate. The heads sit under the tablet, so they cannot be reached until the bezel and tablet are removed |
| M3 × 50 socket head + M3 hex nut (+ medium threadlocker) | 4 | Cross-bolts: foot socket, coupler (×2), head. Nuts sit in hex traps on the rear |
| M3 × 10 knurled thumb screw | 1 | Caddy clamp (tool-free height adjust) |
| Clear bumpers, 8 mm × 1.5 mm self-adhesive | 5 | Pockets under the foot |
| Felt or foam tape, 0.5 mm, 5–8 mm wide | ~0.7 m | Under the bezel lip (stops rattle, protects the glass) |
| Steel washers or a bag of steel shot | about 400 g (500 g max) | Ballast bay (97 × 43 × 16 mm inside) |
| Velcro strap, 25 mm × 1.2 m | 1 | Transport: loops through the two keepers around printer and foot |
| Kensington-type lock, or a steel loop cable plus padlock | 1 | 3 × 7 mm slot and 10 mm eyelet on the foot's rear rim |
| **USB-C OTG adapter with PD charging pass-through** (USB-C male to USB-A female + USB-C PD input), right-angle preferred | 1 | Tablet to printer cable and charger at the same time |
| USB-A to USB-B printer cable, 1–1.5 m | 1 | Adapter to the BP2310's rear USB-B port |
| 5 V / 2 A+ USB charger and USB-C cable | 1 | All-day power |
| Small zip ties (2.5 mm) | 4 | Back of the tray, caddy, and foot strain relief |

> **Charging while in USB host (OTG) mode has to be tested on your tablet.** Many Android tablets do not charge from
> an OTG Y-adapter, or they drop host mode when power is applied. Test this before relying on it: plug in printer and
> charger and confirm the battery % rises while a test page prints. If it does not, there are two options. (a) Use the
> recommended **station** set-up from `../SPEC.md`: printer on a small x86 box, tablet on Wi-Fi, and only the charger in
> the caddy. (b) Use a powered USB hub that supports "charge + OTG" on this model. The caddy and grooves suit every
> variant.

---

## 4. Print settings (0.4 mm nozzle, 0.2 mm layers, PETG at 235–245 °C, bed 75–85 °C)

Use PETG or ASA. **Do not use PLA:** the printer's rear and top get warm, and a car boot at an event gets hot. No part
needs supports.

| Part | Orientation (as exported) | Walls | Top/bottom | Infill | Notes |
|---|---|---|---|---|---|
| foot | Flat, as exported | 4 | 5 / 5 | 25 % gyroid | 212.5 × 205 mm: turn off the skirt or set it to 1 mm on a 220 bed. A 3 mm brim helps the thin tongue tip |
| mast segment ×2 | Lying on its front face, grooves up | 4 | 5 / 5 | 30 % gyroid | Layer lines run along the mast, which is strongest in bending. The cross holes are vertical |
| coupler | Upright | 4 | – | 40 % | Teardrop holes and hex traps need no supports |
| head | Upright (sleeve opening down) | 5 | 6 / 6 | 40 % gyroid | Internal 45° gable roof, no bridge. Plate leans 25° |
| caddy | Upright | 3 | 4 / 4 | 20 % | |
| cradle tray | Back on the bed | 3 | 4 / 4 | 20 % | 0.2 mm first layer; the vent slots print cleanly |
| bezel / bezel_kiosk | **Face down** (exported that way) | 3 | 100 % solid recommended | – | Smooth or textured PEI gives the visible finish. Countersinks are 45° |
| tpu_pad ×2 | Flat, pins up | 3 | – | 100 % | TPU 95A, 20–25 mm/s |
| level_pad ×2 | Flat | 2 | – | 100 % | PETG |

Install the heat-set inserts at about 220 °C with a soldering-iron tip. Press them square and 0.2 mm below flush.

---

## 5. Assembly

1. **Inserts:** 6 into the tray ears (from the top), 4 into the head plate's front face, 1 into the caddy thumb-screw block.
2. **Foot:** stick the 5 bumpers into the underside pockets. Press both TPU pads' pins into the brace rib holes; the pads
   face the printer. Fill the ballast bay.
3. **Mast:** push segment 1 into the foot socket. Put an M3 × 50 bolt through from the front, with the nut in the
   rear trap. Slide the coupler over the joint and insert segment 2 so the two segments butt in the middle; bolt both.
   **Keep the two cable grooves facing the rear** (towards the cable spine).
4. **Caddy:** slide it down over the mast top, with the pocket at the rear, before fitting the head. Lock it about
   6 mm under the head with the thumb screw.
5. **Head:** push it onto the mast top and cross-bolt it.
6. **Cradle:** fix the empty tray to the head plate with 4 × M3 × 8 countersunk screws from *inside* the tray.
7. **Tablet:** lay it in the tray, screen up, USB-C towards the notch. Fit the right-angle USB-C end of the OTG adapter
   through the notch. Zip-tie the lead through the slot pair on the tray back. Stick 0.5 mm felt under the bezel lip,
   then fit the bezel (normal or kiosk) with the 6 tamper-proof screws. The power key is reached with a SIM tool or
   paper clip through the pin hole on the edge.
8. **Cables:** put the OTG adapter in the caddy pocket. Snap the printer cable into one mast groove and the charger
   cable into the other; the 6 mm openings hold 3.5–5 mm cables. At the bottom, both run out through the socket slots
   into the two foot spine channels. Zip-tie them across the spine at the rear slots for strain relief, then take
   them to the printer's rear USB-B port and to the charger. Leave a 50 mm service loop at the tablet, so the cradle
   can be removed without unplugging anything.
9. **Attach to the printer:** put the two level pads under the far-side feet. Lift the near side of the printer about
   5 mm, slide the tongue under it until the TPU pads touch the side wall, and lower the printer. Check it is level,
   then check that the top cover opens fully and that the manual feed and front tray work.
10. **Security (optional):** loop a security cable through the eyelet or Kensington slot and around a desk leg.

To **detach**, lift the printer edge and slide the foot out. The whole kiosk can also travel as one unit with the Velcro
strap through the two keepers, around printer and foot. Use the strap **only for transport**: at low height it crosses
the printer's front cover.

---

## 6. Safety notes

- **Heat:** the fuser area (rear and top) gets hot during long print runs. The mount never sits over it and keeps
  22 mm or more from the side wall. Use **PETG or ASA, not PLA**. Do not put the OTG adapter or charger on top of the
  printer.
- **Vents:** never cover the printer's grille. Choose the mount side without the exhaust, and re-check after any change
  to `side_gap` or `caddy_shift` with `part="clash"`. `./build.sh` runs this check automatically.
- **Toner and paper access:** always test that the top cover opens fully, and that the manual feed slot and front tray
  work, with the mount fitted. Re-measure `pr_side_clear` if the cover swings wider than the printer.
- **Cable strain relief:** use the zip-tie slots on the foot spine, the caddy and the tray back, so a pulled cable loads
  the mount and not the tablet's USB-C socket. Keep the service loop. Route the charger lead off the back of the desk
  so nobody trips on it.
- **Tablet heat:** the tablet back sits on 2 mm standoffs over a slotted back plate. Do not block the slots with labels
  or tape. Keep the screen at the brightness you need and let the kiosk software dim it when idle.
- **Battery:** a tablet charging all day at 100 % ages its battery. If the OS allows a charge limit (for example 80 %),
  use it. Never leave a swollen or damaged tablet in the cradle.
- **Electrical:** use the printer's original mains lead and a certified USB charger. The mount carries USB only.
- **Stability:** fill the ballast bay. If the mast is raised above the default height, add ballast and re-test with
  firm taps before opening the doors.
- **Tongue:** never slide the tongue under a printing printer. Lift the printer gently by its body, not by its trays or
  cover.

---

## 7. Checks that were run

- **Manifold and bed fit:** `python3 -I check_stl.py stl`. It checks every edge of every STL is shared by exactly two
  faces with opposite orientation, and that each part fits 220 × 220 × 250 mm and sits on z = 0. All parts pass.
- **Clash:** `openscad -D 'part="clash"' -o x.stl mount.scad` must report *"Current top level object is empty"*. The
  intersection checked is between the mount and the printer body, a 300 mm volume above the whole footprint (top
  cover and output tray), 150 mm in front (manual feed), 60 mm behind (USB-B, power, exhaust) and the side vent band.
  It passes for landscape and portrait. The TPU pads are left out because they touch the side wall by design.
- **Asserts in `mount.scad`** stop a build if:
  - a mast segment no longer fits the bed;
  - the tray bolt pattern falls off the cradle;
  - the cradle drops to within 20 mm of the printer top;
  - a bezel lip covers the screen;
  - the tongue cannot reach the feet.

## 8. Known risks and open questions

- The printer and tablet dimensions marked low or medium in section 2 are from memory and spec-sheet class, **not
  measured**. Print the tray first and dry-fit the foot before printing the rest.
- **Power-key position:** if the pin hole misses the key, change `pwr_from_top` and reprint only the tray (about 2 h).
- **OTG and charging at the same time** is the biggest functional risk (see the note in section 3).
- **Joint stiffness:** M3 cross-bolts in 0.35 mm-clearance sleeves can allow a little play. A wrap of tape on the mast
  ends, or `fit = 0.25`, makes the joints rigid.
- If the printer's feet sit further in than 80 mm, increase `tongue_reach`. The foot then exceeds a 220 mm bed, so
  reduce `base_out` to match.
