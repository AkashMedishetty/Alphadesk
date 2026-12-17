#!/usr/bin/env bash
# flash-sd.sh — write the full Orbit OS image to the microSD card in the TB-8704, through the
# tablet itself (no card reader). Run on the Mac while the tablet is in the Orbit debug system
# (tb8704-boot.sh --stay), with the microSD card in the tablet's slot.
#
# Safety: writes ONLY /dev/mmcblk1, and only if the tablet's kernel reports it as an SD card
# (type "SD") while mmcblk0 reports as the built-in eMMC (type "MMC"). It shows the card and
# asks for "yes" first, then reads the card back on the tablet and compares checksums.
set -euo pipefail

IMG="${1:-/Volumes/PHE/orbit-os/orbit-os-tb8704.img.gz}"
TABLET_IP="172.16.42.1"
PORT=2324

log() { printf '\033[1m[flash]\033[0m %s\n' "$*"; }
die() { printf '\033[31m[flash] %s\033[0m\n' "$*" >&2; exit 1; }
tablet() {   # run one command line in the tablet's debug shell, print its output
	# markers are split in the command (the shell echoes the typed line) so only output matches
	# separate lines, not "a; b; c": a command ending in "&" would make "& ;" (a syntax error)
	# no echo and no prompt, so only the command's own output lands between the markers
	( sleep 1; printf '%s\n%s\n%s\n%s\n' "stty -echo; PS1=''" "echo __BE''GIN__" "$1" "echo __E''ND__"; sleep "${2:-3}" ) | nc "$TABLET_IP" 23 2>/dev/null |
		tr -d '\377\373\375\001\003\037\r' | sed -n '/^__BEGIN__$/,/^__END__$/p' | sed '1d;$d' || true
}

[ -f "$IMG" ] || die "image not found: $IMG (run tools/build-rootfs.sh first)"
ping -c 1 -t 2 "$TABLET_IP" >/dev/null 2>&1 || die "tablet not reachable at $TABLET_IP: run tb8704-boot.sh --stay first"

info="$(tablet 'echo "TYPE=$(cat /sys/block/mmcblk1/device/type 2>/dev/null) SECTORS=$(cat /sys/block/mmcblk1/size 2>/dev/null) NAME=$(cat /sys/block/mmcblk1/device/name 2>/dev/null) EMMCTYPE=$(cat /sys/block/mmcblk0/device/type 2>/dev/null) EMMC=$(cat /sys/block/mmcblk0/size 2>/dev/null) MOUNTED=$(grep -c mmcblk1 /proc/mounts)"')"
eval "$(echo "$info" | grep -o 'TYPE=[^ ]* SECTORS=[^ ]* NAME=[^ ]* EMMCTYPE=[^ ]* EMMC=[^ ]* MOUNTED=[^ ]*')" || die "could not read the card info: $info"
[ "${TYPE:-}" = "SD" ] || die "mmcblk1 is not an SD card (type '${TYPE:-none}'): is the microSD inserted?"
[ "${EMMCTYPE:-}" = "MMC" ] || die "mmcblk0 is not the built-in eMMC (type '${EMMCTYPE:-none}'): refusing"
[ "${SECTORS:-0}" -gt 0 ] && [ "${SECTORS}" != "${EMMC:-0}" ] || die "unexpected sizes (card ${SECTORS:-?}, eMMC ${EMMC:-?} sectors)"
[ "${MOUNTED:-1}" = 0 ] || die "the card is mounted on the tablet (the OS is running from it?): boot with tb8704-boot.sh --stay"
CARD_GB=$(( SECTORS / 2 / 1024 / 1024 ))
RAW=$(gunzip -c "$IMG" | wc -c | tr -d ' ')
[ "$RAW" -le $(( SECTORS * 512 )) ] || die "image ($RAW bytes) is larger than the card"

log "card in the tablet: ${NAME:-?}, ${CARD_GB} GB (/dev/mmcblk1, type SD)"
log "image: $IMG ($(( RAW / 1024 / 1024 )) MiB unpacked)"
printf 'Erase the microSD card and write Orbit OS to it? Type yes: '
read -r answer
[ "$answer" = yes ] || die "cancelled"

log "writing (about 2-4 minutes)…"
# setsid: the receiver must outlive the telnet session that starts it
tablet "for p in \$(ps | grep '[n]c -l -p $PORT' | awk '{print \$1}'); do kill \$p; done; rm -f /tmp/flash.done /tmp/flash.err; setsid sh -c 'nc -l -p $PORT | gunzip | dd of=/dev/mmcblk1 bs=4M 2>/tmp/flash.err; sync; echo ok > /tmp/flash.done' </dev/null >/dev/null 2>&1 &" 2
listening="$(tablet "ps | grep -c '[n]c -l -p $PORT'" 1 | tail -1)"
[ "${listening:-0}" -ge 1 ] || die "the tablet's receiver did not start; nothing was written"
# Python sender, not nc: macOS nc gave up while the card write held the stream back and
# the tablet then saw a short image. This sends every byte, shows progress, closes the
# sending side only at the end, and fails if the tablet stops taking data for 60 s.
python3 - "$IMG" "$TABLET_IP" "$PORT" <<'PYSEND' || die "sending the image failed (see above)"
import os, socket, sys, time
path, host, port = sys.argv[1], sys.argv[2], int(sys.argv[3])
size = os.path.getsize(path)
s = socket.create_connection((host, port), timeout=60)
sent, last, t0 = 0, 0, time.time()
with open(path, 'rb') as f:
    while True:
        b = f.read(1 << 20)
        if not b:
            break
        s.sendall(b)
        sent += len(b)
        if sent - last >= 32 << 20 or sent == size:
            last = sent
            rate = sent / max(time.time() - t0, 0.1) / 2**20
            print(f"\r[flash] sent {sent >> 20} / {size >> 20} MiB compressed ({rate:.1f} MiB/s)", end='', file=sys.stderr, flush=True)
s.shutdown(socket.SHUT_WR)
print(file=sys.stderr)
s.settimeout(900)
try:
    s.recv(1)
except OSError:
    pass
s.close()
if sent != size:
    sys.exit(f"sent {sent} of {size} bytes")
PYSEND
for i in $(seq 1 120); do
	[ "$(tablet 'cat /tmp/flash.done 2>/dev/null' 1)" = ok ] && break
	sleep 2
done
[ "$(tablet 'cat /tmp/flash.done 2>/dev/null' 1)" = ok ] || die "the write did not finish (see /tmp/flash.err on the tablet)"
log "dd: $(tablet 'tail -2 /tmp/flash.err' 1 | tr '\n' ' ')"

log "verifying: reading the card back on the tablet…"
want=$(gunzip -c "$IMG" | shasum -a 256 | cut -d' ' -f1)
have=$(tablet "head -c $RAW /dev/mmcblk1 | sha256sum | cut -d' ' -f1" 240 | tail -1)
[ "$want" = "$have" ] || die "verify FAILED: image $want, card ${have:-?}"
log "verified ($want)"
log "done: run tb8704-boot.sh (without --stay) to start Orbit OS from the card"
