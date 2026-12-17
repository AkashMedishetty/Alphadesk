#!/usr/bin/env bash
# build-rootfs.sh — build the full Orbit OS (Alpine edge + Phosh) microSD image for the
# Lenovo Tab 4 8 Plus (TB-8704), on a Mac with Apple silicon (or any arm64 host) and Docker.
#
# Output (in $OUT): orbit-os-tb8704.img.gz — an MBR disk image with one ext4 partition
# (LABEL=orbitroot). Write it to the microSD with tools/flash-sd.sh (through the tablet,
# no card reader needed). On first boot the partition grows to fill the card.
#
# Inputs:
#   - kernel modules: modules.tar.gz from the `claude/tb8704-images` branch (checksum verified)
#   - device firmware: taken from the tablet's own backup ($BACKUP: modem.img, system.img,
#     persist.img). Qualcomm/Lenovo firmware is copied into the image only; it is never
#     committed anywhere.
#
# Settings (environment): CLONE, BACKUP, OUT, WORK, ORBIT_PASSWORD (numeric: it is also the
# Phosh unlock PIN), IMAGE_MB (initial image size).
set -euo pipefail

CLONE="${CLONE:-$HOME/Orbit/Alphadesk}"
BACKUP="${BACKUP:-/Volumes/PHE/tb8704-backup-2026-12-16}"
OUT="${OUT:-/Volumes/PHE/orbit-os}"
WORK="${WORK:-$HOME/Orbit/tb8704-port/rootfs-work}"
BRANCH="claude/tb8704-images"
ORBIT_PASSWORD="${ORBIT_PASSWORD:-147147}"
IMAGE_MB="${IMAGE_MB:-3584}"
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

# ---- SSH key for the Mac → tablet USB link (kept on the Mac) ----
[ -f "$SSHDIR/id_ed25519" ] || ssh-keygen -q -t ed25519 -N '' -C orbit-tb8704 -f "$SSHDIR/id_ed25519"
cp "$SSHDIR/id_ed25519.pub" "$WORK/authorized_keys"


# ---- the build itself, in an arm64 Alpine container ----
cat > "$WORK/inside.sh" <<'INSIDE'
#!/bin/sh
set -eu
ROOT=/rootfs
apk add -q e2fsprogs e2fsprogs-extra sfdisk mtools gzip >/dev/null

echo "[inside] installing Alpine edge + Phosh into $ROOT"
mkdir -p $ROOT/etc/apk
cp -r /etc/apk/keys $ROOT/etc/apk/
printf '%s\n' https://dl-cdn.alpinelinux.org/alpine/edge/main https://dl-cdn.alpinelinux.org/alpine/edge/community > $ROOT/etc/apk/repositories
mkdir -p /work/apk-cache
apk add -q -U --root $ROOT --initdb --cache-dir /work/apk-cache \
	alpine-base openrc busybox-extras eudev udev-init-scripts udev-init-scripts-openrc \
	kmod e2fsprogs e2fsprogs-extra sfdisk util-linux \
	dbus dbus-openrc elogind elogind-openrc polkit-elogind \
	networkmanager networkmanager-wifi networkmanager-cli networkmanager-openrc wpa_supplicant \
	bluez bluez-openrc \
	pipewire wireplumber pipewire-pulse pulseaudio-utils alsa-ucm-conf \
	mesa-dri-gallium mesa-egl mesa-gbm mesa-gl \
	phosh phoc squeekboard phosh-mobile-settings phosh-portalsconf tinydm tinydm-openrc \
	gnome-control-center gnome-console gnome-text-editor gnome-calculator portfolio \
	xdg-desktop-portal-gtk adwaita-icon-theme font-cantarell font-noto \
	chromium \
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

# ---- system configuration ----
echo orbit-tb8704 > $ROOT/etc/hostname
printf '127.0.0.1\tlocalhost orbit-tb8704\n::1\tlocalhost\n' > $ROOT/etc/hosts
echo 'LABEL=orbitroot  /  ext4  rw,noatime  0 1' > $ROOT/etc/fstab
ln -sf /usr/share/zoneinfo/Asia/Kolkata $ROOT/etc/localtime

# user orbit: logs straight into Phosh; the password is also the Phosh unlock PIN
chroot $ROOT adduser -D -s /bin/bash orbit
echo "orbit:$ORBIT_PASSWORD" | chroot $ROOT chpasswd
for g in users wheel video input audio plugdev netdev feedbackd; do chroot $ROOT addgroup orbit $g 2>/dev/null || true; done
echo '%wheel ALL=(ALL:ALL) ALL' > $ROOT/etc/sudoers.d/wheel
mkdir -p $ROOT/home/orbit/.ssh $ROOT/root/.ssh
cp /work/authorized_keys $ROOT/home/orbit/.ssh/authorized_keys
cp /work/authorized_keys $ROOT/root/.ssh/authorized_keys
chmod 700 $ROOT/home/orbit/.ssh $ROOT/root/.ssh
chmod 600 $ROOT/home/orbit/.ssh/authorized_keys $ROOT/root/.ssh/authorized_keys
chroot $ROOT chown -R orbit:orbit /home/orbit

# Phosh session via tinydm autologin
chroot $ROOT tinydm-set-session -f -s /usr/share/wayland-sessions/phosh.desktop
sed -i 's/^#\?autologin_user=.*/autologin_user=orbit/' $ROOT/etc/conf.d/tinydm 2>/dev/null || true
grep -q '^autologin_user=orbit' $ROOT/etc/conf.d/tinydm || echo 'autologin_user=orbit' >> $ROOT/etc/conf.d/tinydm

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

# first boot: grow the partition and filesystem to the whole card
cat > $ROOT/etc/init.d/orbit-growfs <<'EOF'
#!/sbin/openrc-run
description="Grow the Orbit OS partition to fill the microSD (first boot)"
depend() { need localmount; }
start() {
	[ -e /etc/orbit-growfs.done ] && return 0
	ebegin "Growing root filesystem to the whole card"
	part=$(findfs LABEL=orbitroot)
	disk=/dev/$(basename "$(readlink -f /sys/class/block/$(basename $part)/..)")
	echo ', +' | sfdisk --no-reread -N 1 "$disk" >/dev/null 2>&1
	partx -u "$disk" 2>/dev/null || true
	resize2fs "$part" >/dev/null 2>&1
	touch /etc/orbit-growfs.done
	eend 0
}
EOF
chmod 755 $ROOT/etc/init.d/orbit-growfs

for s in devfs dmesg udev udev-trigger udev-settle; do chroot $ROOT rc-update add $s sysinit >/dev/null; done
for s in hwclock modules sysctl hostname bootmisc syslog orbit-growfs; do chroot $ROOT rc-update add $s boot >/dev/null 2>&1 || true; done
for s in dbus elogind networkmanager bluetooth sshd orbit-usbnet tinydm; do chroot $ROOT rc-update add $s default >/dev/null; done
for s in killprocs mount-ro savecache; do chroot $ROOT rc-update add $s shutdown >/dev/null 2>&1 || true; done

echo "orbit-os tb8704 $(date -u +%Y-%m-%dT%H:%MZ)" > $ROOT/etc/orbit-release
rm -rf $ROOT/var/cache/apk/*
echo "[inside] rootfs size: $(du -sh $ROOT | cut -f1)"

# ---- disk image: MBR + one ext4 partition (grows on first boot) ----
# sparse image inside the container (only the used blocks take space, ~1.4 GB); sfdisk
# cannot open files on the Docker-shared Kingston volume, so only the .gz goes to $OUT
IMG=/tmp/orbit-os-tb8704.img
OUTGZ=/out/orbit-os-tb8704.img.gz
rm -f $IMG $OUTGZ /out/orbit-os-tb8704.img
truncate -s $(( IMAGE_MB + 1 ))M $IMG
printf 'label: dos\nlabel-id: 0x0b17a704\nstart=2048, type=83\n' | sfdisk -q $IMG
mkfs.ext4 -q -F -L orbitroot -E offset=1048576 -d $ROOT $IMG "${IMAGE_MB}M"
gzip -1 -c $IMG > $OUTGZ
rm -f $IMG
(cd /out && sha256sum orbit-os-tb8704.img.gz > orbit-os-tb8704.img.gz.sha256)
ls -la /out
INSIDE

log "building in an arm64 Alpine container (several minutes; downloads ~700 MB)"
docker run --rm --platform linux/arm64 \
	-e ORBIT_PASSWORD="$ORBIT_PASSWORD" -e IMAGE_MB="$IMAGE_MB" \
	-v "$WORK:/work" -v "$OUT:/out" -v "$BACKUP:/backup:ro" \
	alpine:edge sh /work/inside.sh

log "image: $OUT/orbit-os-tb8704.img.gz ($(du -h "$OUT/orbit-os-tb8704.img.gz" | cut -f1))"
log "user orbit, password/unlock PIN: $ORBIT_PASSWORD  (change it after first boot: passwd)"
log "next: tools/flash-sd.sh  (writes it to the microSD through the tablet)"
