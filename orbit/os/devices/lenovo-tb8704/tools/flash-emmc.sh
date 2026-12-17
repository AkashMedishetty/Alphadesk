#!/usr/bin/env bash
# flash-emmc.sh — install the Orbit OS filesystem on the TB-8704's internal eMMC, in the
# partition Android used for user data ("userdata", ~9.5 GB). This ERASES LineageOS's data
# partition; the full backup on the Kingston restores it. Run on the Mac while the tablet is in
# the Orbit debug system (tb8704-boot.sh --stay).
#
# Safety: writes ONLY the mmcblk0 partition whose GPT name is exactly "userdata", only if
# mmcblk0 is the built-in eMMC (type "MMC") and the partition is not mounted. It shows the
# target and asks for "yes" first, then reads it back on the tablet and compares checksums.
set -euo pipefail

IMG="${1:-/Volumes/PHE/orbit-os/orbit-rootfs-tb8704.ext4.gz}"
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

[ -f "$IMG" ] || die "rootfs image not found: $IMG (run tools/build-rootfs.sh first)"
ping -c 1 -t 2 "$TABLET_IP" >/dev/null 2>&1 || die "tablet not reachable at $TABLET_IP: run tb8704-boot.sh --stay first"

info="$(tablet 'for b in /sys/class/block/mmcblk0p*; do [ "$(sed -n "s/^PARTNAME=//p" $b/uevent)" = userdata ] && echo "PART=$(basename $b) SECTORS=$(cat $b/size) EMMCTYPE=$(cat /sys/block/mmcblk0/device/type) MOUNTED=$(grep -c "^/dev/$(basename $b) " /proc/mounts)"; done')"
eval "$(echo "$info" | grep -o 'PART=[^ ]* SECTORS=[^ ]* EMMCTYPE=[^ ]* MOUNTED=[^ ]*' | head -1)" || die "could not find the userdata partition: $info"
case "${PART:-}" in mmcblk0p[0-9]*) ;; *) die "no userdata partition on mmcblk0 (got '${PART:-none}')" ;; esac
[ "${EMMCTYPE:-}" = "MMC" ] || die "mmcblk0 is not the built-in eMMC (type '${EMMCTYPE:-none}'): refusing"
[ "${MOUNTED:-1}" = 0 ] || die "/dev/$PART is mounted (Orbit OS running from it?): boot with tb8704-boot.sh --stay"
RAW=$(gunzip -c "$IMG" | wc -c | tr -d ' ')
[ "$RAW" -le $(( SECTORS * 512 )) ] || die "rootfs ($RAW bytes) is larger than userdata"
TARGET="/dev/$PART"

log "target: $TARGET (eMMC partition 'userdata', $(( SECTORS / 2048 )) MiB)"
log "rootfs: $IMG ($(( RAW / 1024 / 1024 )) MiB unpacked)"
printf 'Erase the tablet'"'"'s userdata partition and install Orbit OS there? Type yes: '
read -r answer
[ "$answer" = yes ] || die "cancelled"

log "writing (about 2-4 minutes)…"
# setsid: the receiver must outlive the telnet session that starts it
tablet "for p in \$(ps | grep '[n]c -l -p $PORT' | awk '{print \$1}'); do kill \$p; done; rm -f /tmp/flash.done /tmp/flash.err; setsid sh -c 'nc -l -p $PORT | gunzip | dd of=$TARGET bs=4M 2>/tmp/flash.err; sync; echo ok > /tmp/flash.done' </dev/null >/dev/null 2>&1 &" 2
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
have=$(tablet "head -c $RAW $TARGET | sha256sum | cut -d' ' -f1" 240 | tail -1)
[ "$want" = "$have" ] || die "verify FAILED: image $want, card ${have:-?}"
log "verified ($want)"
log "done: Orbit OS is on $TARGET"
