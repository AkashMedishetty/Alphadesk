// =====================================================================
//  Orbit badge kiosk mount
//  Lenovo Tab 4 8 Plus (TB-8704F / TB-8704X) on a Pantum BP2310 (USB)
//  One parametric file. Pick what to build with `part`:
//    openscad -D 'part="foot"' -o stl/foot.stl mount.scad
//  All dimensions in mm. Every assumed dimension is a parameter below;
//  see README.md "Measure these 6 things before printing".
// =====================================================================

/* [What to build] */
// assembly = preview with printer/tablet proxies; others = one printable part in print orientation
part = "assembly"; // [assembly, foot, mast, coupler, head, caddy, tray, bezel, bezel_kiosk, tpu_pad, level_pad, clash, plan]
orientation = "landscape"; // [landscape, portrait]
// which side of the printer the mount sits on (looking at the printer's front)
mount_side = "right"; // [right, left]
// landscape only: which end of the cradle the tablet's USB-C points to. auto = the end nearest the mast
usb_end = "auto"; // [auto, left, right]

/* [Printer: Pantum BP2310 (BP2300 series) -- MEASURE] */
pr_W = 337;   // width, left-right as seen from the front   (assumed, medium confidence)
pr_D = 220;   // depth, front-back, closed trays             (assumed, medium confidence)
pr_H = 178;   // height to top of output tray/cover          (assumed, medium confidence)
// cradle/tablet must stay this far outside the printer footprint (plan view)
pr_side_clear = 10;
// printer rubber feet: distance of feet centres from the side wall / from front & rear
pr_foot_inset_x = 25; // (assumed, low confidence) -- tongue_reach must exceed this
pr_foot_inset_y = 25; // (assumed, low confidence)

/* [Kiosk geometry] */
table_h = 750;                    // desk height
tablet_center_from_floor = 1130;  // 1100..1300 for standing attendees
screen_angle = 65;                // screen tilt from horizontal (60..70)

/* [Tablet: Lenovo Tab 4 8 Plus -- MEASURE] */
tab_L = 210.0;  // long side   (spec 209.8-210, high confidence)
tab_W = 123.0;  // short side  (spec 123, high confidence)
tab_T = 7.0;    // thickness   (spec 7.0, high confidence)
tab_r = 8;      // corner radius (estimate)
scr_L = 172.3;  // active area of 8.0in 16:10 panel (derived, high confidence)
scr_W = 107.7;
scr_off = [0, 0]; // active-area offset from body centre, portrait [u,v] (assumed 0)
// Features in PORTRAIT front view, centre-origin: x = right, y = up (camera end = top)
fcam_pos = [0, tab_L/2 - 9.5]; // front camera, top bezel centre  (medium)
fcam_clear_d = 13;             // clear window kept around the front camera (QR scanning)
rcam_pos = [ tab_W/2 - 13, tab_L/2 - 13]; // rear camera, seen through the FRONT (low)
rcam_d = 14;
usb_pos_x = 0;                 // USB-C on bottom edge, centre (medium-high)
usb_cut_w = 16;                // plug body clearance (use a slim/right-angle plug)
jack_pos_x = 0;                // 3.5 mm jack on top edge (low)
pwr_from_top = 48;             // power key on RIGHT edge, centre distance from top edge (low-medium)
pwr_len = 12;
vol_from_top = 75;             // volume rocker centre from top edge (low-medium)
vol_len = 26;
volume_pin_holes = false;      // true = pin holes for vol +/- too
speaker_slots_x = [-34, -22, 22, 34]; // grille slots in both end walls (speaker location low confidence)

/* [Cradle (tray + bezel)] */
tol = 0.5;          // clearance around tablet, each side
wall = 2.5;         // tray wall
floor_t = 3;        // tray back plate
rib_h = 2;          // air gap behind tablet (standoff pads)
front_gap = 0.5;    // room for 0.5 mm felt/foam on the bezel lip
bezel_t = 3;
lip_long = 4.5;     // lip over the long-edge bezels (body bezel there ~7.6 mm)
lip_short = 8;      // lip over the short-edge bezels (body bezel there ~19 mm)
kiosk_edge = 3;     // kiosk insert: covers this much of the screen at left/right edges
kiosk_bottom = 4;   // kiosk insert: covers this much at the bottom (home-gesture) edge
ear_d = 9;
pin_d = 2.4;        // pin hole to press the power key (SIM tool / paper clip)

/* [Foot (sits beside printer, tongue slides under it)] */
foot_t = 4;
tongue_t = 3;        // printer's feet stand on this; print 2 level_pads for the other side
tongue_reach = 95;   // how far the tongue goes under the printer
tongue_y0 = 15;      // tongue starts this far behind the printer front (keeps front clear)
tongue_y1 = 205;
base_out = 110;      // width of the foot outside the printer
base_d = 200;        // depth of the foot outside the printer
side_gap = 22;       // gap printer side wall -> mast face (vent/airflow + cover clearance)
mast_y = 70;         // mast centre behind printer front face
socket_h = 40;
rim_h = 12;
ballast_bay = true;  // open box ahead of the mast for ~400 g steel washers / shot bag
strap_w = 25;        // Velcro strap width (transport strap keepers)
brace_x = 3;         // TPU-pad brace rib distance from printer side wall
tpu_pad_t = 4;       // TPU pad thickness (pad pre-loads against printer side by tpu_pad_t-brace_x)

/* [Mast] */
mast_w = 48; mast_d = 36;
groove_x = 13;          // two cable grooves on the rear face at +-groove_x
groove_open = 6;        // snap-in opening (cables 3.5..5 mm)
groove_base = 8.5;
groove_depth = 8.5;
max_seg = 200;          // longest mast segment (printed lying down)
fit = 0.35;             // sleeve clearance per side
sl_wall = 3.2;
bolt_from_end = 20;     // cross-bolt distance from each mast end
cpl_half = 40;          // coupler engagement per segment

/* [Head (tilt plate)] */
plate_t = 8;
plate_len = 80;
plate_zc = 45;          // bolt-pattern centre up the plate
pad_dx = 20; pad_dy = 22; // cradle bolt pattern (+-)
mount_y_land = -32;     // bolt-pattern centre relative to tablet centre (local Y), landscape
mount_y_port = -66;     // same, portrait

/* [Cable caddy (OTG adapter pocket)] */
caddy_h = 52;
caddy_box = [62, 26];   // inner pocket for the OTG + charge-passthrough adapter (w x d), depth = caddy_h - 3
caddy_wall = 2.4;
caddy_shift = 8;        // pocket shifted away from the printer (keeps the side-vent band clear)

/* [Hardware] */
ins_d = 4.0;            // M3 heat-set insert hole (M3 x 5.7 x 4.6 inserts: 4.0)
ins_depth = 6.2;
m3 = 3.4;               // M3 clearance
nut_af = 5.6;           // M3 nut across flats + clearance
csk_d = 6.6;            // M3 countersink diameter

$fn = 48;
eps = 0.01;

// --------------------------------------------------------------------
// Derived values
// --------------------------------------------------------------------
S = mount_side == "right" ? 1 : -1;
LAND = orientation == "landscape";
usb_e = usb_end != "auto" ? usb_end : (S == 1 ? "left" : "right");

// portrait (x right, y up) -> cradle local (X right, Y up)
function mp(p) = !LAND ? p : (usb_e == "left" ? [p[1], -p[0]] : [-p[1], p[0]]);

PX = (LAND ? tab_L : tab_W) + 2*tol;   // pocket size
PY = (LAND ? tab_W : tab_L) + 2*tol;
hx = PX/2; hy = PY/2;
wall_top = floor_t + rib_h + tab_T + front_gap;
ear_off = wall + 2.2;                   // ear centre beyond pocket edge
// ears on the long sides
EARS = LAND
  ? [for (sx=[-1,0,1]) for (sy=[-1,1]) [sx*(hx-14), sy*(hy+ear_off)]]
  : [for (sy=[-1,0,1]) for (sx=[-1,1]) [sx*(hx+ear_off), sy*(hy-14)]];
cx_half_r = LAND ? hx + wall : hx + ear_off + ear_d/2;
cy_half_r = LAND ? hy + ear_off + ear_d/2 : hy + wall;

mast_xr = side_gap + mast_w/2;          // mast centre from printer side wall
offset_req = pr_side_clear + cx_half_r - mast_xr;
head_offset = max(0, offset_req);       // tablet centre offset from mast (away from printer)
MX = -head_offset;                      // bolt-pattern centre in cradle local X (right mount, before mirror)
my = LAND ? mount_y_land : mount_y_port;
mx_loc = -S*head_offset;                // actual cradle-local X of bolt pattern

siw = mast_w + 2*fit; sid = mast_d + 2*fit;    // sleeve inner
sow = siw + 2*sl_wall; sod = sid + 2*sl_wall;  // sleeve outer
plate_w = sow;
head_cap = sid/2 + 4;
sock_d = socket_h;

b = -(90 - screen_angle);
pz_tab = floor_t + rib_h + tab_T/2;
function pl2w(py, pz) = [py*cos(b) - pz*sin(b), py*sin(b) + pz*cos(b)]; // plate-local (y,z) -> world (y,z) rel pivot
TC = pl2w(-pz_tab - plate_t, -my + plate_zc);
pivot_z = (tablet_center_from_floor - table_h) - TC[1];
mast_top = pivot_z - head_cap;
mast_total = mast_top - foot_t;
n_seg = ceil(mast_total / max_seg);
seg_len = mast_total / n_seg;
head_h = sock_d + head_cap;     // sleeve height; pivot at its top
// lowest point of the cradle (back plate, bottom edge, incl. ears)
LOW = pl2w(-plate_t, -cy_half_r - my + plate_zc);
cradle_low_z = pivot_z + LOW[1];

echo(str("ORBIT-MOUNT: mast total ", mast_total, " mm in ", n_seg, " segments of ", seg_len, " mm"));
echo(str("ORBIT-MOUNT: tablet centre ", tablet_center_from_floor, " mm from floor; offset from mast ", head_offset, " mm; centre y ", mast_y + TC[0]));
echo(str("ORBIT-MOUNT: cradle lowest point ", cradle_low_z, " mm above desk; printer top ", pr_H + tongue_t));
echo(str("ORBIT-MOUNT: cradle nearest edge ", mast_xr + head_offset - cx_half_r, " mm outside printer side wall"));
assert(seg_len <= 210, "mast segment longer than bed");
assert(abs(mx_loc) + pad_dx + 8 <= cx_half_r, "bolt pattern falls off the cradle: raise side_gap/base_out or use portrait");
assert(cradle_low_z > pr_H + tongue_t + 20, "cradle too low: it would sit near the printer top");
assert(hx - (LAND ? lip_short : lip_long) >= (LAND ? scr_L : scr_W)/2, "bezel lip covers the screen");
assert(hy - (LAND ? lip_long : lip_short) >= (LAND ? scr_W : scr_L)/2, "bezel lip covers the screen");
assert(tongue_reach > pr_foot_inset_x + 15, "tongue does not reach the printer feet");

// --------------------------------------------------------------------
// Helpers
// --------------------------------------------------------------------
module rrect(x0, y0, x1, y1, r, h) {
  hull() for (x=[x0+r, x1-r]) for (y=[y0+r, y1-r]) translate([x, y, 0]) cylinder(r=r, h=h);
}
module rrect_c(sx, sy, r, h) { rrect(-sx/2, -sy/2, sx/2, sy/2, r, h); }
module teardrop2d(r) {
  union() { circle(r=r); polygon([[-r*cos(45), r*sin(45)], [0, r*1.414], [r*cos(45), r*sin(45)]]); }
}
// horizontal hole along Y, tip up (printable without support)
module hole_y(d, len) { rotate([90,0,0]) linear_extrude(height=len, center=true) teardrop2d(d/2); }
// horizontal hole along X, tip up
module hole_x(d, len) { rotate([0,0,90]) hole_y(d, len); }
// hex nut pocket along Y, vertex up
module nut_y(af, depth) { rotate([-90,0,0]) rotate([0,0,30]) cylinder(d=af/cos(30), h=depth, $fn=6); }
// dovetail cable groove profile (opening at y=0 going to -depth)
module groove2d() {
  polygon([[-groove_open/2, 0.6], [groove_open/2, 0.6], [groove_open/2, 0],
           [groove_base/2, -groove_depth], [-groove_base/2, -groove_depth], [-groove_open/2, 0]]);
}

// --------------------------------------------------------------------
// Sleeve family (socket / coupler / head / caddy share this profile)
// --------------------------------------------------------------------
module sleeve_outer(h) { rrect_c(sow, sod, 3, h); }
module sleeve_cavity(z0, h) { translate([-siw/2, -sid/2, z0]) cube([siw, sid, h]); }
// rear groove slots so cables can pass the sleeve
module sleeve_groove_slots(z0, h) {
  for (sx=[-1,1]) translate([sx*groove_x - (groove_base+2)/2, sid/2 - 1, z0]) cube([groove_base+2, sl_wall + 6, h]);
}
// rear boss strip + cross bolt + nut trap at height z
module bolt_boss(h) { translate([-7, sod/2 - 1, 0]) cube([14, 4, h]); }
module cross_bolt(z) {
  translate([0, 0, z]) {
    hole_y(m3, sod + 20);
    translate([0, sod/2 + 3 - 2.6, 0]) nut_y(nut_af, 5);            // nut trap in rear boss
    translate([0, -sod/2 - 5 + 1.0, 0]) rotate([-90,0,0]) cylinder(d=6.5, h=5); // head seat (front)
  }
}

// --------------------------------------------------------------------
// MAST SEGMENT (natural: standing, profile centred, z = 0..seg_len)
// --------------------------------------------------------------------
module mast_segment(len=seg_len) {
  difference() {
    translate([0, 0, 0]) rrect_c(mast_w, mast_d, 2.5, len);
    for (sx=[-1,1]) translate([sx*groove_x, mast_d/2, -1]) linear_extrude(height=len+2) groove2d();
    for (z=[bolt_from_end, len - bolt_from_end]) translate([0,0,z]) rotate([90,0,0]) cylinder(d=m3, h=mast_d+2, center=true);
    // chamfer ends lightly so they enter the sleeves
    for (z=[0, len]) translate([0,0,z]) difference() {
      cube([mast_w+4, mast_d+4, 1.6], center=true);
      cube([mast_w-1.6, mast_d-1.6, 1.7], center=true);
    }
  }
}

// --------------------------------------------------------------------
// COUPLER (natural: standing, z = 0..2*cpl_half)
// --------------------------------------------------------------------
module coupler() {
  H = 2*cpl_half;
  difference() {
    union() { sleeve_outer(H); bolt_boss(H); }
    sleeve_cavity(-1, H + 2);
    sleeve_groove_slots(-1, H + 2);
    cross_bolt(cpl_half - (cpl_half - bolt_from_end));
    cross_bolt(cpl_half + (cpl_half - bolt_from_end));
  }
}

// --------------------------------------------------------------------
// HEAD: sleeve over the mast top + fixed-angle tilt plate (natural)
// --------------------------------------------------------------------
module tilt_plate_shape(len=plate_len) {
  translate([0, 0, head_h]) rotate([b,0,0]) translate([-plate_w/2, -plate_t, 0]) cube([plate_w, plate_t, len]);
}
module head() {
  difference() {
    union() {
      sleeve_outer(head_h);
      bolt_boss(sock_d);
      tilt_plate_shape();
      hull() {
        translate([0,0,head_h - 8]) sleeve_outer(8);
        tilt_plate_shape(16);
      }
    }
    // cavity with 45 deg gable roof (no bridge)
    sleeve_cavity(-1, sock_d + 1);
    hull() {
      translate([-siw/2, -sid/2, sock_d - eps]) cube([siw, sid, eps]);
      translate([-siw/2, -0.5, sock_d + sid/2 - 0.5]) cube([siw, 1, eps]);
    }
    cross_bolt(sock_d - bolt_from_end);
    // heat-set inserts for the cradle, drilled square to the plate face
    translate([0, 0, head_h]) rotate([b,0,0])
      for (dx=[-pad_dx, pad_dx]) for (dz=[-pad_dy, pad_dy])
        translate([dx, -plate_t - 1, plate_zc + dz]) rotate([-90,0,0]) cylinder(d=ins_d, h=ins_depth + 1);
    // lightening / cable window through the plate centre
    translate([0, 0, head_h]) rotate([b,0,0]) translate([0, -plate_t/2, plate_zc]) cube([16, plate_t + 2, 26], center=true);
  }
}

// --------------------------------------------------------------------
// CABLE CADDY: slides on the mast, pocket for the OTG/charging adapter
// --------------------------------------------------------------------
module caddy() {
  bx = caddy_box[0] + 2*caddy_wall; by = caddy_box[1] + caddy_wall;
  difference() {
    union() {
      sleeve_outer(caddy_h);
      translate([-bx/2 + S*caddy_shift, sod/2 - 2, 0]) rrect(0, 0, bx, by + 2, 2, caddy_h);
      // thumb-screw block on the side away from the printer
      translate([S*(sow/2 - 1) + (S==1 ? 0 : -9), -7, 0]) cube([10, 14, caddy_h]);
    }
    sleeve_cavity(-1, caddy_h + 2);
    sleeve_groove_slots(-1, caddy_h + 2);
    // adapter pocket (open top), floor 3 mm, cable exits at the floor front corners
    translate([-caddy_box[0]/2 + S*caddy_shift, sod/2 - 0.5, 3]) cube([caddy_box[0], caddy_box[1], caddy_h]);
    for (sx=[-1,1]) translate([sx*groove_x, sod/2 + 6, -1]) cylinder(d=9, h=6);
    // zip-tie slots in the pocket rear wall
    for (sx=[-1,1]) translate([sx*18 + S*caddy_shift - 1.8, sod/2 + caddy_box[1] - 1, 12]) cube([3.6, caddy_wall + 4, 2.0]);
    // thumb screw: M3 insert, presses on the mast side
    translate([S*(sow/2 + 4), 0, caddy_h/2]) hole_x(ins_d, 20);
  }
}

// --------------------------------------------------------------------
// FOOT (natural, right-side mount: printer side wall at x=0, printer front at y=0)
// --------------------------------------------------------------------
module foot_body() {
  sx0 = mast_xr - sow/2; sx1 = mast_xr + sow/2;
  sy0 = mast_y - sod/2;  sy1 = mast_y + sod/2;
  union() {
    // tongue under the printer, wedge tip
    hull() {
      translate([-tongue_reach + 14, tongue_y0, 0]) rrect(0, 0, tongue_reach - 14 + 6, tongue_y1 - tongue_y0, 4, tongue_t);
      translate([-tongue_reach, tongue_y0, 0]) rrect(0, 0, 6, tongue_y1 - tongue_y0, 3, 1.0);
    }
    // base plate
    rrect(0, 0, base_out, base_d, 6, foot_t);
    // outer + rear rim
    translate([base_out - 3, 0, 0]) rrect(0, 0, 3, base_d, 1, rim_h);
    translate([brace_x, base_d - 3, 0]) cube([base_out - brace_x - 1, 3, rim_h]);
    // brace rib along printer side (carries the TPU pads)
    translate([brace_x, 22, 0]) cube([3, 160, 22]);
    // socket + rear bolt boss
    translate([mast_xr, mast_y, 0]) { sleeve_outer(foot_t + socket_h); bolt_boss(foot_t + socket_h); }
    // gussets: towards printer (short, low) and outward
    for (y=[mast_y - 12, mast_y + 12 - 3]) {
      translate([0, y + 3, 0]) rotate([90,0,0]) linear_extrude(3)
        polygon([[brace_x + 1, foot_t], [sx0 + 1, foot_t], [sx0 + 1, foot_t + 24]]);
      translate([0, y + 3, 0]) rotate([90,0,0]) linear_extrude(3)
        polygon([[sx1 - 1, foot_t], [base_out - 2, foot_t], [base_out - 2, rim_h], [sx1 - 1, foot_t + socket_h - 6]]);
    }
    // spine: cable-channel backbone from socket to rear edge
    translate([mast_xr - 20, sy1 - 1, 0]) cube([40, base_d - sy1 + 1, 13]);
    // ballast bay ahead of the mast (also braces the socket front)
    if (ballast_bay) translate([brace_x + 3, 0, 0]) difference() {
      rrect(0, 2, base_out - brace_x - 3 - 2, sy0 + 1, 3, 20);
    }
    // transport-strap keepers on the outer rim
    for (y=[30, base_d - 42]) translate([base_out - 3, y, 0]) cube([10.5, 12, strap_w + 9]);
    // security tab (Kensington slot + cable eyelet) on the rear rim
    translate([base_out - 34, base_d - 3, 0]) cube([30, 3, 24]);
  }
}
module foot() {
  sy1 = mast_y + sod/2;
  difference() {
    foot_body();
    // socket cavity + groove slots + cross bolt
    translate([mast_xr, mast_y, 0]) {
      sleeve_cavity(foot_t, socket_h + 1);
      sleeve_groove_slots(foot_t, socket_h + 1);
      cross_bolt(foot_t + bolt_from_end);
    }
    // ballast bay pocket
    if (ballast_bay) translate([brace_x + 3 + 2.4, 2 + 2.4, foot_t]) rrect(0, 0, base_out - brace_x - 3 - 2 - 4.8, mast_y - sod/2 + 1 - 2 - 4.8, 1.5, 30);
    // spine cable grooves (dovetail, open on top)
    for (sx=[-1,1]) translate([mast_xr + sx*groove_x, sy1 - 2, 13]) rotate([-90,0,0])
      linear_extrude(height=base_d) mirror([0,1,0]) groove2d();
    // the rear rim must not close the grooves
    for (sx=[-1,1]) translate([mast_xr + sx*groove_x - groove_base/2, base_d - 4, foot_t]) cube([groove_base, 6, rim_h]);
    // zip-tie strain relief across the spine near the rear edge (slots + under-channel)
    for (sx=[-1,1]) translate([mast_xr + sx*24 - 1.8, base_d - 25, -1]) cube([3.6, 2.6, foot_t + 2]);
    translate([mast_xr - 26, base_d - 25.4, -1]) cube([52, 3.4, 1 + 1.4]);
    // transport-strap slots
    for (y=[30, base_d - 42]) translate([base_out + 0.2, y - 1, foot_t]) cube([4.6, 14, strap_w + 1]);
    // TPU pad pin holes in the brace rib
    for (y=[45, 160]) for (dy=[-8, 8]) translate([brace_x + 1.5, y + dy, 13]) hole_x(3.2, 10);
    // Kensington slot (3 x 7 mm standard) + 10 mm eyelet for a looped security cable
    translate([base_out - 26, base_d - 1.5, 14]) cube([7.4, 8, 3.4], center=true);
    translate([base_out - 12, base_d - 1.5, 13]) hole_y(10, 8);
    // bumper pockets (8 mm x 1.5 mm clear bumpers) under the outside part
    for (p=[[10,10], [base_out - 10, 10], [10, base_d - 10], [base_out - 10, base_d - 10], [55, base_d/2]])
      translate([p[0], p[1], -1]) cylinder(d=8.6, h=1 + 1.2);
    // lightening + grip windows in the tongue (away from the feet zones)
    // (one central window only: the printer's feet sit near its corners, see pr_foot_inset_*)
    translate([-tongue_reach + 30, (tongue_y0 + tongue_y1)/2 - 25, -1]) rrect(0, 0, tongue_reach - 50, 50, 5, tongue_t + 2);
  }
}

// --------------------------------------------------------------------
// CRADLE TRAY (natural = print: back on z=0, screen up)
// --------------------------------------------------------------------
module cradle_outline(h) {
  union() {
    rrect_c(PX + 2*wall, PY + 2*wall, tab_r - 2, h);
    for (e=EARS) hull() {
      translate([e[0], e[1], 0]) cylinder(d=ear_d, h=h);
      translate([e[0] - sign(e[0])*(abs(e[0]) > hx ? 3 : 0), e[1] - sign(e[1])*(abs(e[1]) > hy ? 3 : 0), 0]) cylinder(d=ear_d, h=h);
    }
  }
}
// cut through a tablet edge wall at portrait point p with portrait outward normal n
module edge_cut(p, n, along, z0, z1, depth=wall + 4, inset=1.5) {
  q = mp(p); m = mp(n);
  translate([q[0], q[1], z0]) rotate([0, 0, atan2(m[1], m[0])])
    translate([-inset, -along/2, 0]) cube([depth + inset, along, z1 - z0]);
}
module edge_pin(p, n, d) {
  q = mp(p); m = mp(n);
  translate([q[0], q[1], floor_t + rib_h + tab_T/2]) rotate([0, 0, atan2(m[1], m[0])]) rotate([0,90,0]) cylinder(d=d, h=20, $fn=24);
}
// portrait edge points (on the pocket wall, including tol)
function pe_top(x) = [x,  tab_L/2 + tol];
function pe_bot(x) = [x, -tab_L/2 - tol];
function pe_rgt(yfromtop) = [ tab_W/2 + tol, tab_L/2 - yfromtop];

RIBS0 = [for (sx=[-1,-0.35,0.35,1]) for (sy=[-1,1]) [sx*(hx - 12), sy*(hy - 12)]];
// drop any standoff that would sit over the rear-camera window
RIBS = [for (r=RIBS0) if (norm(r - mp(rcam_pos)) > rcam_d/2 + 6) r];
module tray() {
  zt = floor_t + rib_h;          // tablet back
  difference() {
    cradle_outline(wall_top);
    // pocket
    translate([0, 0, floor_t]) rrect_c(PX, PY, tab_r, wall_top);
    // heat-set inserts in the ears (from the top)
    for (e=EARS) translate([e[0], e[1], wall_top - ins_depth]) cylinder(d=ins_d, h=ins_depth + 1);
    // countersunk M3 to the head plate (heads hide under the tablet)
    for (dx=[-pad_dx, pad_dx]) for (dy=[-pad_dy, pad_dy]) translate([mx_loc + dx, my + dy, 0]) {
      translate([0,0,-1]) cylinder(d=m3, h=floor_t + 2);
      translate([0,0,floor_t - 1.75]) cylinder(d1=m3, d2=csk_d, h=1.76);
      translate([0,0,floor_t]) cylinder(d=csk_d, h=3);
    }
    // ventilation slots in the back (whole slots only, clear of bolts, standoffs, zip slots, camera)
    for (x=[-hx + 12 : 8 : hx - 10]) for (y=[-hy + 12 : 24 : hy - 20]) if (slot_ok(x, y))
      translate([x - 1.75, y, -1]) rrect(0, 0, 3.5, 18, 1.7, floor_t + 2);
    // rear camera window
    translate([mp(rcam_pos)[0], mp(rcam_pos)[1], -1]) cylinder(d=rcam_d, h=floor_t + 2);
    // USB-C notch (open to the top, bezel closes it)
    edge_cut(pe_bot(usb_pos_x), [0,-1], usb_cut_w, zt - 0.5, wall_top + 1);
    // 3.5 mm jack
    edge_cut(pe_top(jack_pos_x), [0, 1], 8, zt + tab_T/2 - 3.5, wall_top + 1);
    // speaker / air slots in both end walls
    for (x=speaker_slots_x) {
      edge_cut(pe_top(x), [0, 1], 4, zt + 1.2, wall_top - 1.8);
      edge_cut(pe_bot(x), [0,-1], 4, zt + 1.2, wall_top - 1.8);
    }
    // button relief (wall thinned to 1.5 mm, buttons never pressed by the wall)
    edge_cut(pe_rgt(pwr_from_top), [1,0], pwr_len + 3, zt + 0.8, zt + tab_T - 0.8, depth=1.0);
    edge_cut(pe_rgt(vol_from_top), [1,0], vol_len + 3, zt + 0.8, zt + tab_T - 0.8, depth=1.0);
    // pin hole for the power key
    edge_pin(pe_rgt(pwr_from_top), [1,0], pin_d);
    if (volume_pin_holes) for (d=[-vol_len/2 + 5, vol_len/2 - 5]) edge_pin(pe_rgt(vol_from_top + d), [1,0], pin_d);
    // zip-tie slot pairs to hold the USB cable on the back
    for (z=ZIPS) for (s=[-1,1]) translate([z[0] - 1.8 + s*3.6, z[1] - 1.0, -1]) cube([2.0, 3.2, floor_t + 2]);
  }
  // standoff pads (air gap behind the tablet)
  for (r=PADS) translate([r[0], r[1], floor_t - eps]) rrect_c(7, 7, 1.5, rib_h + eps);
}
ZIPS = LAND ? [[ (usb_e == "left" ? -1 : 1)*(hx - 22), 0]] : [[0, -hy + 22]];
PADS = concat(RIBS, [[mx_loc, my + pad_dy + 9], [mx_loc, my - pad_dy - 9]]);
function box_hit(a, b) = !(a[2] < b[0] || a[0] > b[2] || a[3] < b[1] || a[1] > b[3]);
VENT_EXCL = concat(
  [[mx_loc - pad_dx - 6, my - pad_dy - 6, mx_loc + pad_dx + 6, my + pad_dy + 6]],
  [for (r=PADS) [r[0] - 6, r[1] - 6, r[0] + 6, r[1] + 6]],
  [for (z=ZIPS) [z[0] - 9, z[1] - 5, z[0] + 9, z[1] + 5]],
  [[mp(rcam_pos)[0] - rcam_d/2 - 3, mp(rcam_pos)[1] - rcam_d/2 - 3, mp(rcam_pos)[0] + rcam_d/2 + 3, mp(rcam_pos)[1] + rcam_d/2 + 3]]);
function slot_ok(x, y) = len([for (e=VENT_EXCL) if (box_hit([x - 1.75, y, x + 1.75, y + 18], e)) 1]) == 0
  && y + 18 < hy - 8 && x + 1.75 < hx - 8;

// --------------------------------------------------------------------
// BEZEL (natural: z = 0..bezel_t, sits on wall_top; printed face down)
// --------------------------------------------------------------------
module bezel(kiosk=false) {
  lx = LAND ? lip_short : lip_long;
  ly = LAND ? lip_long  : lip_short;
  ax = (LAND ? scr_L : scr_W)/2;  ay = (LAND ? scr_W : scr_L)/2;
  so = mp(scr_off);
  difference() {
    cradle_outline(bezel_t);
    // screen opening
    if (!kiosk) translate([0,0,-1]) rrect(-hx + lx, -hy + ly, hx - lx, hy - ly, 3, bezel_t + 2);
    else translate([so[0], so[1], -1]) rrect(-ax + kiosk_edge, -ay + kiosk_bottom, ax - kiosk_edge, ay, 2, bezel_t + 2);
    // front camera window (QR scanning)
    translate([mp(fcam_pos)[0], mp(fcam_pos)[1], -1]) cylinder(d=fcam_clear_d, h=bezel_t + 2);
    // countersunk screws into the ear inserts (use tamper-proof M3 for anti-theft)
    for (e=EARS) translate([e[0], e[1], 0]) {
      translate([0,0,-1]) cylinder(d=m3, h=bezel_t + 2);
      translate([0,0,bezel_t - 1.75]) cylinder(d1=m3, d2=csk_d, h=1.76);
      translate([0,0,bezel_t]) cylinder(d=csk_d, h=2);
    }
  }
}

// --------------------------------------------------------------------
// Small parts
// --------------------------------------------------------------------
module tpu_pad() {   // print in TPU 95A, pins up
  translate([-13, -8, 0]) rrect(0, 0, 26, 16, 3, tpu_pad_t);
  for (dy=[-8, 8]) translate([dy, 0, tpu_pad_t - eps]) cylinder(d=3.0, h=3);
}
module level_pad() { // goes under the printer's two feet on the other side
  difference() {
    cylinder(d=34, h=tongue_t + 1.2);
    translate([0,0,tongue_t]) cylinder(d=28, h=5);
  }
}

// --------------------------------------------------------------------
// Placement in the world (printer front-left-bottom corner at origin)
// --------------------------------------------------------------------
side_x = S == 1 ? pr_W : 0;
module at_mast() { translate([side_x + S*mast_xr, mast_y, 0]) children(); }
module at_cradle() {
  at_mast() translate([0, 0, mast_top - sock_d + head_h]) rotate([b,0,0])
    translate([0, -plate_t, plate_zc]) rotate([90,0,0]) translate([-mx_loc, -my, 0]) children();
}
module side_mirror() { if (S == 1) children(); else mirror([1,0,0]) children(); }

module mount_parts(pads=true) {
  translate([side_x, 0, 0]) side_mirror() foot();
  for (i=[0:n_seg-1]) at_mast() translate([0, 0, foot_t + i*seg_len]) mast_segment();
  for (i=[1:n_seg-1]) if (n_seg > 1) at_mast() translate([0, 0, foot_t + i*seg_len - cpl_half]) coupler();
  at_mast() translate([0, 0, mast_top - sock_d]) head();
  at_mast() translate([0, 0, mast_top - sock_d - caddy_h - 6]) caddy();
  at_cradle() tray();
  at_cradle() translate([0,0,wall_top]) bezel(false);
  if (pads) translate([side_x, 0, 0]) side_mirror() for (y=[45,160]) translate([brace_x - tpu_pad_t, y, 13]) rotate([0,90,0]) rotate([0,0,90]) tpu_pad();
}

// keep-out volumes the mount must never enter
module keepouts() {
  // printer body (stands on its ~5 mm feet on the tongue / level pads)
  translate([0, 0, tongue_t + 5]) cube([pr_W, pr_D, pr_H - 5]);
  // top cover swing + output tray reach-in (whole footprint, 300 mm up)
  translate([0, 0, tongue_t + pr_H]) cube([pr_W, pr_D, 300]);
  // front: manual feed / paper tray / attendee reach (full width, 150 mm out)
  translate([0, -150, 0]) cube([pr_W, 150, tongue_t + pr_H]);
  // side vent band on the mount side (above 25 mm, 15 mm out)
  translate([S == 1 ? pr_W : -15, 15, 25]) cube([15, pr_D - 30, pr_H - 25]);
  // rear: USB-B / power / fuser exhaust (60 mm behind)
  translate([0, pr_D, 0]) cube([pr_W, 60, tongue_t + pr_H]);
}

module printer_proxy() {
  z0 = tongue_t;
  color([0.86, 0.86, 0.84]) difference() {
    translate([0, 0, z0 + 6]) rrect(0, 0, pr_W, pr_D, 10, pr_H - 6);
    // top output tray recess (paper lands face-down here)
    translate([45, 25, z0 + pr_H - 8]) rotate([-4,0,0]) rrect(0, 0, pr_W - 90, 135, 6, 20);
  }
  color([0.25, 0.25, 0.27]) {
    for (x=[pr_foot_inset_x, pr_W - pr_foot_inset_x]) for (y=[pr_foot_inset_y, pr_D - pr_foot_inset_y]) translate([x, y, z0]) cylinder(d=18, h=6.01);
    // manual feed slot + front tray cover seam
    translate([40, -0.6, z0 + 62]) cube([pr_W - 80, 1, 5]);
    translate([25, -0.6, z0 + 20]) cube([pr_W - 50, 1, 1.2]);
    translate([25, -0.6, z0 + 120]) cube([pr_W - 50, 1, 1.2]);
    // top cover seam
    translate([20, 165, z0 + pr_H - 0.5]) cube([pr_W - 40, 1.2, 1]);
    // USB-B + power at the rear
    translate([pr_W*0.72, pr_D - 0.5, z0 + 35]) cube([12, 1, 11]);
    translate([pr_W*0.15, pr_D - 0.5, z0 + 30]) cube([26, 1, 20]);
    // side vent grille
    for (y=[60:8:150]) translate([-0.6, y, z0 + 50]) cube([1, 3, 70]);
  }
  color([0.2, 0.2, 0.2]) translate([pr_W/2, -0.7, z0 + 140]) rotate([90,0,0])
    linear_extrude(0.5) text("PANTUM BP2310", size=9, halign="center");
}
module tablet_proxy() {
  zt = floor_t + rib_h;
  tx = (LAND ? tab_L : tab_W); ty = (LAND ? tab_W : tab_L);
  color([0.12, 0.12, 0.14]) translate([0, 0, zt]) rrect_c(tx, ty, tab_r, tab_T);
  so = mp(scr_off);
  color([0.25, 0.55, 0.85]) translate([so[0], so[1], zt + tab_T]) rrect_c(LAND ? scr_L : scr_W, LAND ? scr_W : scr_L, 1, 0.3);
  color("white") translate([so[0], so[1] + 8, zt + tab_T + 0.3]) linear_extrude(0.3) text("CHECK-IN", size=12, halign="center", valign="center");
  color([0.2, 0.2, 0.2]) translate([so[0], so[1] - 18, zt + tab_T + 0.3]) linear_extrude(0.3) square([60, 14], center=true);
  color("black") translate([mp(fcam_pos)[0], mp(fcam_pos)[1], zt + tab_T]) cylinder(d=4, h=0.6);
}
module cables() {
  // simple proxies: tablet USB-C -> caddy -> mast groove -> foot spine -> printer USB-B / wall charger
  cz = mast_top - sock_d - caddy_h - 6;
  usbq = mp([usb_pos_x, -tab_L/2 - tol - 6]);
  module seg(a, c) { hull() { translate(a) sphere(d=4.5, $fn=12); translate(c) sphere(d=4.5, $fn=12); } }
  mxw = side_x + S*mast_xr;
  rear = mast_y + sod/2 + 10;
  color([0.1, 0.1, 0.1]) {
    seg([mxw - S*groove_x, mast_y + mast_d/2 - 4, foot_t + 4], [mxw - S*groove_x, mast_y + mast_d/2 - 4, cz + 20]);
    seg([mxw + S*groove_x, mast_y + mast_d/2 - 4, foot_t + 4], [mxw + S*groove_x, mast_y + mast_d/2 - 4, cz + 20]);
    seg([mxw - S*groove_x, mast_y + mast_d/2 - 4, foot_t + 6], [mxw - S*groove_x, base_d + 15, foot_t + 6]);
    seg([mxw + S*groove_x, mast_y + mast_d/2 - 4, foot_t + 6], [mxw + S*groove_x, base_d + 15, foot_t + 6]);
    // to printer USB-B
    seg([mxw - S*groove_x, base_d + 15, foot_t + 6], [pr_W*0.72 + 6, pr_D + 30, 20]);
    seg([pr_W*0.72 + 6, pr_D + 30, 20], [pr_W*0.72 + 6, pr_D + 3, tongue_t + 40]);
    // charger lead off the back of the desk
    seg([mxw + S*groove_x, base_d + 15, foot_t + 6], [mxw + S*groove_x + S*20, pr_D + 120, 2]);
  }
}
module keepout_ghosts() {
  color([1, 0.15, 0.1, 0.10]) translate([0, 0, tongue_t + pr_H + 0.5]) cube([pr_W, pr_D, 240]);
  color([1, 0.55, 0.0, 0.12]) translate([0, -150, 0]) cube([pr_W, 150, tongue_t + pr_H]);
  color([1, 0.15, 0.1, 0.9]) translate([pr_W/2, 60, tongue_t + pr_H + 120]) rotate([90,0,0]) linear_extrude(0.6)
    text("KEEP CLEAR: output tray + top cover", size=9, halign="center");
  color([1, 0.4, 0.0, 0.9]) translate([pr_W/2, -150, 120]) rotate([90,0,0]) linear_extrude(0.6)
    text("KEEP CLEAR: manual feed + front tray", size=9, halign="center");
}
module table_proxy() { color([0.55, 0.42, 0.30]) translate([-120, -260, -18]) cube([pr_W + 520, 600, 18]); }

module assembly() {
  table_proxy();
  printer_proxy();
  translate([S == 1 ? 0 : pr_W, 0, 0]) for (y=[pr_foot_inset_y, pr_D - pr_foot_inset_y])
    translate([S == 1 ? pr_foot_inset_x : -pr_foot_inset_x, y, 0]) color([0.3,0.6,0.35]) level_pad();
  color([0.18, 0.42, 0.62]) mount_parts();
  at_cradle() tablet_proxy();
  cables();
  keepout_ghosts();
}

// --------------------------------------------------------------------
// Part selector (print orientation)
// --------------------------------------------------------------------
if (part == "assembly") assembly();
else if (part == "foot") side_mirror() foot();
else if (part == "mast") translate([0, 0, mast_d/2]) rotate([90, 0, 0]) mast_segment();  // front face on the bed, grooves up
else if (part == "coupler") coupler();
else if (part == "head") head();
else if (part == "caddy") caddy();
else if (part == "tray") tray();
else if (part == "bezel") translate([0,0,bezel_t]) rotate([180,0,0]) bezel(false);
else if (part == "bezel_kiosk") translate([0,0,bezel_t]) rotate([180,0,0]) bezel(true);
else if (part == "tpu_pad") tpu_pad();
else if (part == "level_pad") level_pad();
else if (part == "clash") intersection() { mount_parts(pads=false); keepouts(); }   // must be EMPTY (TPU pads touch the side wall by design)
else if (part == "plan") { printer_proxy(); color([0.18,0.42,0.62]) mount_parts(); at_cradle() tablet_proxy(); }
