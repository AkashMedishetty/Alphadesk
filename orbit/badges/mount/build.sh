#!/usr/bin/env bash
# Export every printable part to stl/ and render PNGs to ../../docs/mount/.
# Needs: openscad (2021.01+), xvfb-run for headless PNGs.  Usage: ./build.sh [extra -D overrides...]
set -euo pipefail
cd "$(dirname "$0")"
DOCS=../../docs/mount
mkdir -p stl "$DOCS"
X=""; command -v xvfb-run >/dev/null && X="xvfb-run -a"
EXTRA=("$@")

stl() { # name part [extra -D]
  local name=$1 part=$2; shift 2
  echo "== $name"
  openscad -q -o "stl/$name.stl" -D "part=\"$part\"" "$@" "${EXTRA[@]}" mount.scad &
  throttle
}
throttle() { while [ "$(jobs -rp | wc -l)" -ge "${JOBS:-4}" ]; do sleep 1; done; }
png() { # name part camera [extra -D]   (camera = rx,ry,rz rotation; --viewall frames it)
  local name=$1 part=$2 cam=$3; shift 3
  $X openscad -q -o "$DOCS/$name.png" --imgsize=1600,1200 --colorscheme=Tomorrow \
     --camera=0,0,0,"$cam",0 --viewall --autocenter -D "part=\"$part\"" "$@" "${EXTRA[@]}" mount.scad &
  throttle
}
pngr() { # rendered (CGAL) part render
  local name=$1 part=$2 cam=$3; shift 3
  $X openscad -q --render -o "$DOCS/$name.png" --imgsize=1400,1050 --colorscheme=Tomorrow \
     --camera=0,0,0,"$cam",0 --viewall --autocenter -D "part=\"$part\"" "$@" "${EXTRA[@]}" mount.scad &
  throttle
}

# --- STLs (landscape is the default cradle) ---
stl foot foot
stl foot_left foot -D 'mount_side="left"'
stl mast_segment_x2 mast
stl coupler coupler
stl head_65deg head
stl caddy caddy
stl cradle_tray_landscape tray
stl bezel_landscape bezel
stl bezel_kiosk_landscape bezel_kiosk
stl cradle_tray_portrait tray -D 'orientation="portrait"'
stl mast_segment_portrait_x2 mast -D 'orientation="portrait"'
stl bezel_portrait bezel -D 'orientation="portrait"'
stl bezel_kiosk_portrait bezel_kiosk -D 'orientation="portrait"'
stl tpu_pad_x2 tpu_pad
stl level_pad_x2 level_pad

wait

# --- manifold + bed-fit check ---
python3 -I check_stl.py stl || true

# --- clash check: mount vs printer keep-out zones must be empty ---
clash() {
  local o=$1 out
  rm -f "/tmp/orbit_clash_$o.stl"
  out=$(openscad -o "/tmp/orbit_clash_$o.stl" -D 'part="clash"' -D "orientation=\"$o\"" "${EXTRA[@]}" mount.scad 2>&1 || true)
  if grep -qi "top level object is empty" <<<"$out"; then
    echo "clash check ($o): PASS (no intersection with printer body / top-cover / front / rear / side-vent keep-out zones)"
  else
    echo "clash check ($o): FAIL - intersection written to /tmp/orbit_clash_$o.stl"; fi
}
clash landscape & clash portrait & wait

# --- renders ---
png assembly_front assembly 62,0,28
png assembly_side assembly 80,0,90
png assembly_rear assembly 60,0,215
png assembly_plan plan 0,0,0
png assembly_portrait assembly 62,0,28 -D 'orientation="portrait"'
pngr part_foot foot 50,0,30
pngr part_mast_segment mast 50,0,30
pngr part_coupler coupler 55,0,210
pngr part_head head 65,0,320
pngr part_caddy caddy 50,0,210
pngr part_tray tray 40,0,20
pngr part_bezel bezel 0,0,0
pngr part_bezel_kiosk bezel_kiosk 0,0,0
pngr part_tray_portrait tray 40,0,20 -D 'orientation="portrait"'
pngr part_tpu_pad tpu_pad 50,0,30
pngr part_level_pad level_pad 50,0,30
wait
echo done
