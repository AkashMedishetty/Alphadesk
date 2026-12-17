#!/usr/bin/env bash
# build-rootfs.sh — build Orbit OS for the Lenovo Tab 4 8 Plus (TB-8704) on a Mac with Apple
# silicon (or any arm64 host) and Docker.
#
# Orbit OS is the Orbit client as the whole UI: Alpine edge, sway as an invisible kiosk (no
# bar, no borders) and Chromium app windows: the Orbit client, served by an Orbit hub that runs
# on the tablet itself (127.0.0.1:8787), and the personal WhatsApp panel (WhatsApp Web).
# The on-screen keyboard is Orbit's own (osk.js in the Orbit OS extension, in the client and
# in WhatsApp); orbit-device (127.0.0.1:8790) gives the client the tablet's controls; orbit-time
# keeps the clock (read-only Qualcomm RTC + saved offset, ntpd). No desktop, no lock screen.
#
# Output (in $OUT):
#   orbit-os-tb8704.img.gz        MBR disk image, one ext4 partition (LABEL=orbitroot): microSD
#   orbit-rootfs-tb8704.ext4.gz   the same filesystem alone: for the eMMC userdata partition
# On first boot the filesystem grows to fill the card / partition.
#
# Inputs:
#   - kernel modules: modules.tar.gz from the `claude/tb8704-images` branch (checksum verified)
#   - device firmware: taken from the tablet's own backup ($BACKUP: modem.img, system.img,
#     persist.img). Qualcomm/Lenovo firmware is copied into the image only; it is never
#     committed anywhere.
#
#   - Orbit hub + client: exported with `git archive` from $SRCBRANCH (no checkout), built
#     inside the container (client: vite; hub: bundled with esbuild so it starts fast)
#
# Settings (environment): CLONE, BACKUP, OUT, WORK, SRCBRANCH, ORBIT_PASSWORD (user orbit,
# for ssh/sudo), ORBIT_DEMO (1 = hub with demo data; default 0), IMAGE_MB (initial size).
# The hub's setup secret is generated on the tablet at first boot (root only) and handed to
# the local Orbit client by orbit-device, so first-run setup is just "your name".
set -euo pipefail

CLONE="${CLONE:-$HOME/Orbit/Alphadesk}"
BACKUP="${BACKUP:-/Volumes/PHE/tb8704-backup-2026-12-16}"
OUT="${OUT:-/Volumes/PHE/orbit-os}"
WORK="${WORK:-$HOME/Orbit/tb8704-port/rootfs-work}"
BRANCH="claude/tb8704-images"
ORBIT_PASSWORD="${ORBIT_PASSWORD:-147147}"
IMAGE_MB="${IMAGE_MB:-3072}"
SRCBRANCH="${SRCBRANCH:-claude/gracious-faraday-7zhjlf}"
ORBIT_DEMO="${ORBIT_DEMO:-0}"
SSHDIR="$HOME/Orbit/tb8704-port/ssh"

log() { printf '\033[1m[rootfs]\033[0m %s\n' "$*"; }
die() { printf '\033[31m[rootfs] %s\033[0m\n' "$*" >&2; exit 1; }

command -v docker >/dev/null || die "docker not found"
docker info >/dev/null 2>&1 || die "Docker is not running: start Docker Desktop and run again"
for f in modem.img system.img persist.img; do
	[ -f "$BACKUP/$f" ] || die "missing $BACKUP/$f (the tablet backup)"
done
mkdir -p "$OUT" "$WORK" "$SSHDIR"

# ---- kernel modules from the images branch ----
log "fetching $BRANCH"
git -C "$CLONE" fetch --no-tags -q origin "$BRANCH"
REV="$(git -C "$CLONE" rev-parse "refs/remotes/origin/$BRANCH")"
git -C "$CLONE" show "$REV:tb8704-stage1/modules.tar.gz" > "$WORK/modules.tar.gz"
git -C "$CLONE" show "$REV:tb8704-stage1/SHA256SUMS" > "$WORK/SHA256SUMS"
want="$(awk '$2=="modules.tar.gz"{print $1}' "$WORK/SHA256SUMS")"
have="$(shasum -a 256 "$WORK/modules.tar.gz" | cut -d' ' -f1)"
[ -n "$want" ] && [ "$want" = "$have" ] || die "modules.tar.gz checksum mismatch at $REV"
log "modules from ${REV:0:12}"

# ---- Orbit hub + client source (git archive of $SRCBRANCH: nothing is checked out) ----
git -C "$CLONE" fetch --no-tags -q origin "$SRCBRANCH"
SRCREV="$(git -C "$CLONE" rev-parse "refs/remotes/origin/$SRCBRANCH")"
rm -rf "$WORK/src" && mkdir -p "$WORK/src"
git -C "$CLONE" archive "$SRCREV" orbit/hub orbit/client orbit/shared orbit/package.json orbit/os/device orbit/native | tar -x -C "$WORK/src"
echo "${SRCREV}" > "$WORK/src/REV"
log "Orbit source from ${SRCREV:0:12}"

# ---- SSH key for the Mac → tablet USB link (kept on the Mac) ----
[ -f "$SSHDIR/id_ed25519" ] || ssh-keygen -q -t ed25519 -N '' -C orbit-tb8704 -f "$SSHDIR/id_ed25519"
cp "$SSHDIR/id_ed25519.pub" "$WORK/authorized_keys"


# ---- the build itself, in an arm64 Alpine container ----
cat > "$WORK/inside.sh" <<'INSIDE'
#!/bin/sh
set -eu
ROOT=/rootfs
apk add -q e2fsprogs e2fsprogs-extra sfdisk mtools gzip nodejs npm coreutils >/dev/null

# ---- build the Orbit client and hub (arm64, inside the container's own disk: fast) ----
echo "[inside] building Orbit from $(cat /work/src/REV | cut -c1-12)"
rm -rf /build && cp -r /work/src /build
mkdir -p /work/npm-cache
(cd /build/orbit/client && npm ci --no-audit --no-fund --loglevel=error --cache /work/npm-cache && npm run build --silent)
(cd /build/orbit/hub && npm ci --no-audit --no-fund --loglevel=error --cache /work/npm-cache \
	&& node_modules/.bin/esbuild src/index.ts --bundle --platform=node --format=esm --target=node22 \
		--packages=external --outfile=dist/bundle/hub.mjs --log-level=warning \
	&& npm prune --omit=dev --no-audit --no-fund --loglevel=error)
[ -f /build/orbit/client/dist/index.html ] && [ -f /build/orbit/hub/dist/bundle/hub.mjs ] || { echo "[inside] ERROR: Orbit build failed"; exit 1; }
# the native Orbit OS shell (Qt Quick)
apk add -q -U cmake samurai g++ qt6-qtbase-dev qt6-qtdeclarative-dev qt6-qtwebsockets-dev qt6-qtshadertools-dev poppler-qt6-dev qt6-qtbase-private-dev >/dev/null
cmake -S /build/orbit/native -B /build/native-build -G Ninja -DCMAKE_BUILD_TYPE=Release >/dev/null
ninja -C /build/native-build >/dev/null
[ -x /build/native-build/orbit ] || { echo "[inside] ERROR: native shell build failed"; exit 1; }
echo "[inside] native shell: $(du -h /build/native-build/orbit | cut -f1)"

echo "[inside] installing Alpine edge + Orbit shell into $ROOT"
mkdir -p $ROOT/etc/apk
cp -r /etc/apk/keys $ROOT/etc/apk/
printf '%s\n' https://dl-cdn.alpinelinux.org/alpine/edge/main https://dl-cdn.alpinelinux.org/alpine/edge/community > $ROOT/etc/apk/repositories
mkdir -p /work/apk-cache
apk add -q -U --root $ROOT --initdb --cache-dir /work/apk-cache \
	alpine-base openrc busybox-extras eudev udev-init-scripts udev-init-scripts-openrc \
	kmod e2fsprogs e2fsprogs-extra sfdisk util-linux \
	dbus dbus-openrc seatd seatd-openrc \
	networkmanager networkmanager-wifi networkmanager-cli networkmanager-openrc wpa_supplicant \
	mesa-dri-gallium mesa-egl mesa-gbm \
	sway chromium font-inter font-noto font-noto-emoji font-dejavu \
	qt6-qtbase qt6-qtdeclarative qt6-qtwebsockets qt6-qtsvg qt6-qtwayland qt6-qtmultimedia poppler-qt6 ffmpeg mpv yt-dlp bluez \
	nodejs \
	zram-init zram-init-openrc \
	openssh openssh-server-pam sudo bash nano htop tzdata ca-certificates \
	linux-firmware-qcom
echo "[inside] packages: $(ls $ROOT/lib/apk/db >/dev/null && grep -c '^P:' $ROOT/lib/apk/db/installed)"

# ---- kernel modules ----
tar -xzf /work/modules.tar.gz -C $ROOT
KVER=$(ls $ROOT/lib/modules | head -1)
chroot $ROOT depmod -a "$KVER"
echo "[inside] modules for $KVER"

# ---- device firmware from the tablet's backup ----
FW=$ROOT/lib/firmware
DEV=$FW/qcom/msm8953/lenovo/tb8704
mkdir -p $DEV $FW/wlan/prima
mkdir -p /tmp/nonhlos
mcopy -n -i /backup/modem.img '::/image/*' /tmp/nonhlos/
echo "[inside] firmware in modem.img: $(ls /tmp/nonhlos | sed 's/\..*//' | sort -u | tr '\n' ' ')"
for f in /tmp/nonhlos/wcnss.* /tmp/nonhlos/a506_zap.* /tmp/nonhlos/venus.* /tmp/nonhlos/adsp.*; do
	[ -f "$f" ] && cp "$f" $DEV/
done
# qcom_wcnss and venus look for these default names at the top of /lib/firmware
cp $DEV/wcnss.* $DEV/venus.* $FW/
# Wi-Fi calibration (NV): the tablet's own copy on /persist (the one under
# /system/vendor/firmware/wlan/prima is only a link to it)
debugfs -R "dump /WCNSS_qcom_wlan_nv.bin $FW/wlan/prima/WCNSS_qcom_wlan_nv.bin" /backup/persist.img 2>/dev/null
# GPU zap shader lives in the system image, not in modem.img
for f in a506_zap.mdt a506_zap.b00 a506_zap.b01 a506_zap.b02; do
	debugfs -R "dump /system/vendor/firmware/$f $DEV/$f" /backup/system.img 2>/dev/null
done
for f in $FW/wlan/prima/WCNSS_qcom_wlan_nv.bin $DEV/a506_zap.mdt $DEV/a506_zap.b02 $DEV/wcnss.mdt $DEV/venus.mdt; do
	[ -s "$f" ] || { echo "[inside] ERROR: firmware missing or empty: $f"; exit 1; }
done
ls -la $DEV $FW/wlan/prima
# keep only the Qualcomm firmware this SoC can use (linux-firmware-qcom is large)
find $FW/qcom -mindepth 1 -maxdepth 1 ! -name 'a530*' ! -name 'a300*' ! -name 'msm8953' ! -name 'venus-*' -exec rm -rf {} + 2>/dev/null || true

# ---- Orbit: hub (bundled) + client ----
mkdir -p $ROOT/opt/orbit/hub $ROOT/opt/orbit/client
cp -r /build/orbit/hub/dist /build/orbit/hub/node_modules /build/orbit/hub/package.json $ROOT/opt/orbit/hub/
cp -r /build/orbit/client/dist $ROOT/opt/orbit/client/
cp /work/src/REV $ROOT/opt/orbit/REV
# Orbit OS pieces: device service, WhatsApp panel extension, session
D=/work/src/orbit/os/device
mkdir -p $ROOT/opt/orbit/device $ROOT/etc/orbit
cp $D/orbit-device.mjs $D/orbit-drop.mjs $ROOT/opt/orbit/device/
cp -r $D/whatsapp-panel $ROOT/opt/orbit/whatsapp-panel
cp $D/sway.conf $ROOT/etc/orbit/sway.conf
install -m 0755 $D/orbit-app $ROOT/usr/local/bin/orbit-app
install -m 0755 $D/orbit-shell $ROOT/usr/local/bin/orbit-shell
install -m 0755 /build/native-build/orbit $ROOT/usr/local/bin/orbit
mkdir -p $ROOT/etc/orbit/apps.d $ROOT/etc/orbit/scenes.d
install -m 0755 $D/orbit-session $ROOT/usr/local/bin/orbit-session
install -m 0755 $D/orbit-time $ROOT/etc/init.d/orbit-time
mkdir -p $ROOT/etc/periodic/15min
printf '#!/bin/sh\n/etc/init.d/orbit-time save\n' > $ROOT/etc/periodic/15min/orbit-time
chmod 755 $ROOT/etc/periodic/15min/orbit-time
echo "[inside] Orbit: $(du -sh $ROOT/opt/orbit | cut -f1)"

# ---- system configuration ----
echo orbit-tb8704 > $ROOT/etc/hostname
printf '127.0.0.1\tlocalhost orbit-tb8704\n::1\tlocalhost\n' > $ROOT/etc/hosts
echo 'LABEL=orbitroot  /  ext4  rw,noatime  0 1' > $ROOT/etc/fstab
ln -sf /usr/share/zoneinfo/Asia/Kolkata $ROOT/etc/localtime

# user orbit runs the hub and the kiosk (password for ssh/sudo only: there is no login screen)
chroot $ROOT adduser -D -s /bin/bash orbit
echo "orbit:$ORBIT_PASSWORD" | chroot $ROOT chpasswd
# seatd hands the screen and input to members of group "seat" (seatd -g seat)
chroot $ROOT getent group seat >/dev/null || chroot $ROOT addgroup -S seat
for g in users wheel video input audio seat netdev; do chroot $ROOT addgroup orbit $g 2>/dev/null || true; done
echo '%wheel ALL=(ALL:ALL) ALL' > $ROOT/etc/sudoers.d/wheel
mkdir -p $ROOT/home/orbit/.ssh $ROOT/root/.ssh
cp /work/authorized_keys $ROOT/home/orbit/.ssh/authorized_keys
cp /work/authorized_keys $ROOT/root/.ssh/authorized_keys
chmod 700 $ROOT/home/orbit/.ssh $ROOT/root/.ssh
chmod 600 $ROOT/home/orbit/.ssh/authorized_keys $ROOT/root/.ssh/authorized_keys
chroot $ROOT chown -R orbit:orbit /home/orbit

# ---- Orbit hub: local, supervised ----
cat > $ROOT/etc/conf.d/orbit-hub <<EOF
export ORBIT_DATA_DIR=/var/lib/orbit
export ORBIT_PUBLIC_URL=http://127.0.0.1:8787
export ORBIT_DEMO=$ORBIT_DEMO
export ORBIT_LOG_LEVEL=info
export NODE_ENV=production
EOF
cat > $ROOT/etc/init.d/orbit-hub <<'EOF'
#!/sbin/openrc-run
description="Orbit hub (runs on this tablet, 127.0.0.1:8787)"
supervisor=supervise-daemon
command=/usr/bin/node
command_args="/opt/orbit/hub/dist/bundle/hub.mjs"
command_user="orbit:orbit"
directory="/opt/orbit/hub"
respawn_delay=2
respawn_max=0
output_log=/var/log/orbit/hub.log
error_log=/var/log/orbit/hub.log
depend() { need localmount loopback; after networkmanager; }
start_pre() {
	mkdir -p /var/lib/orbit /var/log/orbit /var/lib/orbit-os
	chown orbit:orbit /var/lib/orbit /var/log/orbit
	chmod 700 /var/lib/orbit-os
	# per-tablet setup secret, made once on first boot; only root (and orbit-device) can read it
	if [ ! -s /var/lib/orbit-os/setup-secret ]; then
		head -c 12 /dev/urandom | base64 | tr '+/' '-_' | tr -d '=\n' > /var/lib/orbit-os/setup-secret
		chmod 600 /var/lib/orbit-os/setup-secret
	fi
	ORBIT_SETUP_SECRET="$(cat /var/lib/orbit-os/setup-secret)"
	export ORBIT_SETUP_SECRET
	# Claude for Jarvis / Orbit: the key is entered on the tablet (Settings → Assistant), never baked in
	if [ -s /var/lib/orbit-os/anthropic-key ]; then
		ANTHROPIC_API_KEY="$(cat /var/lib/orbit-os/anthropic-key)"
		export ANTHROPIC_API_KEY
	fi
}
EOF
chmod 755 $ROOT/etc/init.d/orbit-hub

# ---- Orbit kiosk: sway session (orbit-session, from orbit/os/device) ----
cat > $ROOT/etc/init.d/orbit-kiosk <<'EOF'
#!/sbin/openrc-run
description="Orbit kiosk: sway session with the Orbit client and the WhatsApp panel"
supervisor=supervise-daemon
command=/usr/local/bin/orbit-session
command_user="orbit:orbit"
respawn_delay=1
respawn_max=0
output_log=/var/log/orbit/kiosk.log
error_log=/var/log/orbit/kiosk.log
depend() { need seatd orbit-hub; }
start_pre() {
	mkdir -p /run/orbit-xdg /var/log/orbit
	chown orbit:orbit /run/orbit-xdg /var/log/orbit
	chmod 700 /run/orbit-xdg
}
# supervise-daemon only signals dbus-run-session: end the whole session (sway, Chromium) so a
# restart does not leave the old sway holding the screen
stop_post() {
	for p in sway chromium dbus-daemon; do pkill -TERM -u orbit -x "$p" 2>/dev/null; done
	sleep 1
	for p in sway chromium dbus-daemon; do pkill -KILL -u orbit -x "$p" 2>/dev/null; done
	return 0
}
EOF
chmod 755 $ROOT/etc/init.d/orbit-kiosk

# ---- orbit-device: the tablet's controls for the Orbit client (root, 127.0.0.1:8790 only) ----
cat > $ROOT/etc/init.d/orbit-device <<'EOF'
#!/sbin/openrc-run
description="Orbit device service (brightness, Wi-Fi, battery, power, app switching)"
supervisor=supervise-daemon
command=/usr/bin/node
command_args="/opt/orbit/device/orbit-device.mjs"
respawn_delay=2
respawn_max=0
output_log=/var/log/orbit/device.log
error_log=/var/log/orbit/device.log
depend() { need localmount loopback; after networkmanager; }
start_pre() { mkdir -p /var/log/orbit; }
EOF
chmod 755 $ROOT/etc/init.d/orbit-device

# ---- orbit-drop: LocalSend v2 peer (user orbit; LAN :53317 TCP+UDP, control on 127.0.0.1:8791) ----
cat > $ROOT/etc/init.d/orbit-drop <<'EOF'
#!/sbin/openrc-run
description="Orbit Drop (LocalSend: files and messages with nearby phones and computers)"
supervisor=supervise-daemon
command=/usr/bin/node
command_args="/opt/orbit/device/orbit-drop.mjs"
command_user="orbit:orbit"
directory="/home/orbit"
respawn_delay=2
respawn_max=0
output_log=/var/log/orbit/drop.log
error_log=/var/log/orbit/drop.log
export HOME=/home/orbit
depend() { need localmount loopback; after networkmanager orbit-device; }
start_pre() { mkdir -p /var/log/orbit; chown orbit:orbit /var/log/orbit; }
EOF
chmod 755 $ROOT/etc/init.d/orbit-drop

# compressed swap in RAM (3 GB tablet)
cat > $ROOT/etc/conf.d/zram-init <<'EOF'
load_on_start=yes
unload_on_stop=yes
num_devices=1
type0=swap
flag0=
size0=1024
maxs0=1
algo0=zstd
labl0=zram_swap
EOF

# keep the USB debug link: NetworkManager leaves usb* alone, orbit-usbnet keeps 172.16.42.1
mkdir -p $ROOT/etc/NetworkManager/conf.d
printf '[keyfile]\nunmanaged-devices=interface-name:usb*\n' > $ROOT/etc/NetworkManager/conf.d/orbit-usb.conf
cat > $ROOT/etc/init.d/orbit-usbnet <<'EOF'
#!/sbin/openrc-run
description="USB debug network to the Mac (172.16.42.1, DHCP for the Mac)"
depend() { need localmount; before sshd; }
start() {
	ebegin "Orbit USB network"
	for i in /sys/class/net/usb*; do
		[ -e "$i" ] || continue
		ifc=$(basename "$i")
		ip link set "$ifc" up
		ip addr show "$ifc" | grep -q 172.16.42.1 || ip addr add 172.16.42.1/24 dev "$ifc"
		printf 'start 172.16.42.2\nend 172.16.42.2\ninterface %s\nmax_leases 1\nlease_file /run/udhcpd.leases\noption subnet 255.255.255.0\n' "$ifc" > /run/udhcpd.conf
		touch /run/udhcpd.leases
		udhcpd /run/udhcpd.conf
	done
	eend 0
}
EOF
chmod 755 $ROOT/etc/init.d/orbit-usbnet
sed -i 's/^#\?ListenAddress .*//' $ROOT/etc/ssh/sshd_config
printf 'PasswordAuthentication no\nPermitRootLogin prohibit-password\n' >> $ROOT/etc/ssh/sshd_config

# first boot: grow to the whole microSD, or to the whole eMMC userdata partition
cat > $ROOT/etc/init.d/orbit-growfs <<'EOF'
#!/sbin/openrc-run
description="Grow the Orbit OS filesystem to its card / partition (first boot)"
depend() { need localmount; }
start() {
	[ -e /etc/orbit-growfs.done ] && return 0
	ebegin "Growing root filesystem"
	part=$(awk '$2=="/" {print $1}' /proc/mounts | tail -1)
	case "$part" in /dev/*) ;; *) part=$(findfs LABEL=orbitroot) ;; esac
	disk=$(basename "$(readlink -f /sys/class/block/$(basename $part)/..)")
	# microSD (MBR, partition 1): grow the partition first; eMMC userdata is already full size
	if [ "$(cat /sys/block/$disk/device/type 2>/dev/null)" = SD ]; then
		echo ', +' | sfdisk --no-reread -N 1 "/dev/$disk" >/dev/null 2>&1
		partx -u "/dev/$disk" 2>/dev/null || true
	fi
	resize2fs "$part" >/dev/null 2>&1
	touch /etc/orbit-growfs.done
	eend 0
}
EOF
chmod 755 $ROOT/etc/init.d/orbit-growfs

for s in devfs dmesg udev udev-trigger udev-settle; do chroot $ROOT rc-update add $s sysinit >/dev/null; done
# no hwclock: the PMIC RTC is read-only and counts from 1970; orbit-time restores the clock
for s in loopback modules sysctl hostname bootmisc syslog zram-init orbit-time orbit-growfs; do chroot $ROOT rc-update add $s boot >/dev/null 2>&1 || true; done
for s in dbus seatd networkmanager ntpd crond sshd orbit-usbnet orbit-hub orbit-device orbit-drop orbit-kiosk; do chroot $ROOT rc-update add $s default >/dev/null; done
# start default-runlevel services in parallel (boot speed)
sed -i 's/^#\?rc_parallel=.*/rc_parallel="YES"/' $ROOT/etc/rc.conf
for s in killprocs mount-ro savecache; do chroot $ROOT rc-update add $s shutdown >/dev/null 2>&1 || true; done

echo "orbit-os tb8704 $(date -u +%Y-%m-%dT%H:%MZ) orbit $(cut -c1-12 /work/src/REV)" > $ROOT/etc/orbit-release
rm -rf $ROOT/var/cache/apk/*
echo "[inside] rootfs size: $(du -sh $ROOT | cut -f1)"

# ---- disk image: MBR + one ext4 partition (grows on first boot) ----
# sparse image inside the container (only the used blocks take space, ~1.4 GB); sfdisk
# cannot open files on the Docker-shared Kingston volume, so only the .gz goes to $OUT
IMG=/tmp/orbit-os-tb8704.img
PART=/tmp/orbit-rootfs.ext4
rm -f $IMG $PART /out/orbit-os-tb8704.img /out/orbit-os-tb8704.img.gz /out/orbit-rootfs-tb8704.ext4.gz
mkfs.ext4 -q -F -L orbitroot -d $ROOT $PART "${IMAGE_MB}M"
# eMMC userdata: the filesystem alone
gzip -1 -c $PART > /out/orbit-rootfs-tb8704.ext4.gz
# microSD: MBR + the same filesystem at 1 MiB
truncate -s $(( IMAGE_MB + 1 ))M $IMG
printf 'label: dos\nlabel-id: 0x0b17a704\nstart=2048, type=83\n' | sfdisk -q $IMG
dd if=$PART of=$IMG bs=1M seek=1 conv=notrunc,sparse status=none
gzip -1 -c $IMG > /out/orbit-os-tb8704.img.gz
rm -f $IMG $PART
(cd /out && sha256sum orbit-os-tb8704.img.gz orbit-rootfs-tb8704.ext4.gz > SHA256SUMS)
ls -la /out
INSIDE

log "building in an arm64 Alpine container (several minutes)"
docker run --rm --platform linux/arm64 \
	-e ORBIT_PASSWORD="$ORBIT_PASSWORD" -e IMAGE_MB="$IMAGE_MB" -e ORBIT_DEMO="$ORBIT_DEMO" \
	-v "$WORK:/work" -v "$OUT:/out" -v "$BACKUP:/backup:ro" \
	alpine:edge sh /work/inside.sh

log "microSD image: $OUT/orbit-os-tb8704.img.gz ($(du -h "$OUT/orbit-os-tb8704.img.gz" | cut -f1))"
log "eMMC rootfs:   $OUT/orbit-rootfs-tb8704.ext4.gz ($(du -h "$OUT/orbit-rootfs-tb8704.ext4.gz" | cut -f1))"
log "Orbit hub demo mode: $ORBIT_DEMO;  user orbit password (ssh/sudo): $ORBIT_PASSWORD"
