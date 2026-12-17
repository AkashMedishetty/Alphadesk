#!/usr/bin/env bash
# tb8704-boot.sh — boot the newest Orbit OS test image on the Lenovo Tab 4 8 Plus in one step.
#
# Runs on the computer the tablet is plugged into (macOS or Linux; needs adb, fastboot, git, nc).
# Nothing is flashed: lk2nd and the Orbit image are loaded into RAM with `fastboot boot`.
#
#   1. fetches the newest images from the `claude/tb8704-images` branch and checks SHA256SUMS
#   2. gets the tablet into fastboot from wherever it is:
#        LineageOS (adb)            → adb reboot bootloader
#        Orbit test system (USB net) → reboot-bootloader over telnet
#        Lenovo fastboot / lk2nd     → used as is
#   3. fastboot boot lk2nd.img, waits for lk2nd, fastboot boot orbit-boot.img
#   4. waits for the tablet's USB network and saves its hardware report
#
# Options:  --no-fetch   use the images already in $IMG
#           --no-report  do not wait for the tablet / fetch the report
#           --stay       stay in the debug system even if Orbit OS is on the microSD
#                        (needed before tools/flash-sd.sh rewrites the card)
# Settings (environment): CLONE (git clone of Alphadesk), IMG (image folder), REPORTS
set -euo pipefail

CLONE="${CLONE:-$HOME/Orbit/Alphadesk}"
IMG="${IMG:-$HOME/Orbit/tb8704-port/images}"
REPORTS="${REPORTS:-$HOME/Orbit/tb8704-port/reports}"
BRANCH="claude/tb8704-images"
TABLET_IP="172.16.42.1"
FETCH=1
REPORT=1
STAY=0
SSHKEY="${SSHKEY:-$HOME/Orbit/tb8704-port/ssh/id_ed25519}"
for a in "$@"; do
	case "$a" in
	--no-fetch) FETCH=0 ;;
	--no-report) REPORT=0 ;;
	--stay) STAY=1 ;;
	-h|--help) sed -n '2,20p' "$0"; exit 0 ;;
	*) echo "unknown option: $a" >&2; exit 2 ;;
	esac
done

log() { printf '\033[1m[tb8704]\033[0m %s\n' "$*"; }
die() { printf '\033[31m[tb8704] %s\033[0m\n' "$*" >&2; exit 1; }

ping_once() {
	if [ "$(uname)" = Darwin ]; then ping -c 1 -t 1 "$1" >/dev/null 2>&1
	else ping -c 1 -W 1 "$1" >/dev/null 2>&1; fi
}
sha256() {
	if command -v sha256sum >/dev/null; then sha256sum "$@"; else shasum -a 256 "$@"; fi
}
fastboot_product() {
	fastboot getvar product 2>&1 | awk -F': *' '/^product:/{print $2; exit}'
}
wait_fastboot() {    # $1 = seconds
	local i sent=0
	for i in $(seq 1 "$1"); do
		[ -n "$(fastboot devices 2>/dev/null)" ] && return 0
		# a restart that ignored the "bootloader" reason lands in Android: redirect it once
		if [ "$sent" = 0 ] && [ "$(adb get-state 2>/dev/null || true)" = device ]; then
			log "tablet came up in Android instead: adb reboot bootloader"
			adb reboot bootloader
			sent=1
		fi
		sleep 1
	done
	return 1
}

command -v adb >/dev/null || die "adb not found (brew install android-platform-tools)"
command -v fastboot >/dev/null || die "fastboot not found (brew install android-platform-tools)"

# ---- 1. newest images ----
if [ "$FETCH" = 1 ]; then
	[ -d "$CLONE/.git" ] || die "no git clone at $CLONE (set CLONE=...)"
	log "fetching $BRANCH"
	git -C "$CLONE" fetch --no-tags -q origin "$BRANCH"
	REV="$(git -C "$CLONE" rev-parse "refs/remotes/origin/$BRANCH")"
	mkdir -p "$IMG"
	TMP="$(mktemp -d)"
	for f in lk2nd.img orbit-boot.img SHA256SUMS README.md; do
		git -C "$CLONE" show "$REV:tb8704-stage1/$f" > "$TMP/$f"
	done
	(cd "$TMP" && grep -E " (lk2nd|orbit-boot)\.img$" SHA256SUMS | sha256 -c - >/dev/null) || die "checksum mismatch in $REV"
	mv "$TMP/lk2nd.img" "$TMP/orbit-boot.img" "$TMP/SHA256SUMS" "$TMP/README.md" "$IMG/"
	rmdir "$TMP"
	log "images at ${REV:0:12}: $(grep 'at commit' "$IMG/README.md" | sed 's/.*at commit \([0-9a-f]*\).*/source \1/')"
fi
[ -f "$IMG/lk2nd.img" ] && [ -f "$IMG/orbit-boot.img" ] || die "images missing in $IMG"
log "orbit-boot.img $(sha256 "$IMG/orbit-boot.img" | cut -c1-16)…"

# ---- 2. get to fastboot ----
if [ -n "$(fastboot devices 2>/dev/null)" ]; then
	log "tablet already in fastboot ($(fastboot_product))"
elif [ "$(adb get-state 2>/dev/null || true)" = device ]; then
	log "tablet in Android: adb reboot bootloader"
	adb reboot bootloader
elif ping_once "$TABLET_IP"; then
	if nc -z -w 2 "$TABLET_IP" 23 2>/dev/null; then
		log "tablet in the Orbit debug system: restarting into fastboot"
		( sleep 1; echo "reboot-bootloader"; sleep 2 ) | nc "$TABLET_IP" 23 >/dev/null 2>&1 || true
	elif [ -f "$SSHKEY" ] && nc -z -w 2 "$TABLET_IP" 22 2>/dev/null; then
		log "tablet running Orbit OS: restarting over ssh"
		ssh -i "$SSHKEY" -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o ConnectTimeout=5 \
			root@"$TABLET_IP" 'reboot' >/dev/null 2>&1 || true
	else
		die "tablet answers on $TABLET_IP but neither telnet nor ssh: hold power 10 s, then run again"
	fi
else
	die "tablet not found: plug it in and turn it on (LineageOS with USB debugging, or fastboot)"
fi
wait_fastboot 120 || die "tablet did not reach fastboot within 120 s (hold power 10 s, then run again)"

# ---- 3. lk2nd, then Orbit ----
if [ "$(fastboot_product)" != "lk2nd-msm8953" ]; then
	log "loading lk2nd into RAM"
	fastboot boot "$IMG/lk2nd.img"
	sleep 3
	wait_fastboot 30 || die "lk2nd did not come up"
	for _ in $(seq 1 10); do [ "$(fastboot_product)" = "lk2nd-msm8953" ] && break; sleep 1; done
	[ "$(fastboot_product)" = "lk2nd-msm8953" ] || die "fastboot answers, but not as lk2nd ($(fastboot_product))"
fi
log "booting Orbit OS from RAM"
fastboot boot "$IMG/orbit-boot.img"

# ---- 4. wait for the tablet and save its report ----
[ "$REPORT" = 1 ] || { log "done"; exit 0; }
log "waiting for the tablet's USB network ($TABLET_IP)…"
for i in $(seq 1 90); do ping_once "$TABLET_IP" && break; sleep 1; done
ping_once "$TABLET_IP" || die "no USB network after 90 s — look at the tablet's screen"
if [ "$STAY" = 1 ]; then
	for i in $(seq 1 15); do nc -z -w 1 "$TABLET_IP" 23 2>/dev/null && break; sleep 1; done
	( sleep 1; echo "touch /stay"; sleep 1 ) | nc "$TABLET_IP" 23 >/dev/null 2>&1 || true
	log "debug system kept (microSD not started): ready for tools/flash-sd.sh"
fi
sleep 5
mkdir -p "$REPORTS"
OUTF="$REPORTS/$(date +%Y%m%d-%H%M%S)-report.txt"
( sleep 1; echo "cat /report.txt; echo __END__"; sleep 8 ) | nc "$TABLET_IP" 23 2>/dev/null |
	tr -d '\377\373\375\001\003\037\r' | sed -n '/^== Orbit OS/,/^__END__/p' | sed '$d' > "$OUTF" || true
if [ -s "$OUTF" ]; then
	log "report saved: $OUTF ($(wc -l < "$OUTF" | tr -d ' ') lines)"
	sed -n '/^== display ==/,/^== usb udc ==/p' "$OUTF" | sed '$d'
else
	log "tablet is up, but the report could not be read (telnet $TABLET_IP)"
fi
log "done — next time just run this script again"
