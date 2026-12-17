#!/usr/bin/env bash
# Build the Orbit OS stage-1 test images for the Lenovo Tab 4 8 Plus (TB-8704).
#
# Output (in $OUT, default ./out):
#   lk2nd.img        lk2nd with the TB-8704 entry (secondary bootloader)
#   orbit-boot.img   mainline kernel + msm8953-lenovo-tb8704.dtb + debug initramfs
#
# Neither is flashed by this script. Test with `fastboot boot` only (see README.md).
#
# Needs (Ubuntu/Debian): gcc-aarch64-linux-gnu gcc-arm-none-eabi libnewlib-arm-none-eabi
#   device-tree-compiler flex bison bc libssl-dev libelf-dev cpio mkbootimg
# and an aarch64 static busybox (BUSYBOX=/path/to/busybox, e.g. from Ubuntu's
# busybox-static:arm64 package).
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
WORK="${WORK:-$HERE/work}"
OUT="${OUT:-$HERE/out}"
KERNEL_REPO="${KERNEL_REPO:-https://github.com/msm8953-mainline/linux}"
KERNEL_BRANCH="${KERNEL_BRANCH:-7.1.3/main}"
LK2ND_REPO="${LK2ND_REPO:-https://github.com/msm8916-mainline/lk2nd}"
LK2ND_REF="${LK2ND_REF:-main}"
BUSYBOX="${BUSYBOX:?set BUSYBOX to an aarch64 static busybox binary}"
JOBS="${JOBS:-$(nproc)}"
# default: the copy of AOSP mkbootimg that ships inside lk2nd (set after the lk2nd checkout)
MKBOOTIMG="${MKBOOTIMG:-}"

KDIR="${KDIR:-$WORK/linux}"
LKDIR="${LKDIR:-$WORK/lk2nd}"
mkdir -p "$WORK" "$OUT"

# ---------- kernel ----------
[ -d "$KDIR/.git" ] || git clone --depth 1 -b "$KERNEL_BRANCH" "$KERNEL_REPO" "$KDIR"
cp "$HERE/msm8953-lenovo-tb8704.dts" "$KDIR/arch/arm64/boot/dts/qcom/"
cp "$HERE/lenovo-tb8704.config" "$KDIR/arch/arm64/configs/"
grep -q 'msm8953-lenovo-tb8704.dtb' "$KDIR/arch/arm64/boot/dts/qcom/Makefile" ||
	sed -i 's#^dtb-$(CONFIG_ARCH_QCOM)\t+= msm8953-lenovo-kuntao.dtb#&\ndtb-$(CONFIG_ARCH_QCOM)\t+= msm8953-lenovo-tb8704.dtb#' \
		"$KDIR/arch/arm64/boot/dts/qcom/Makefile"

# TB-8704 panel driver (generated from the tablet's downstream DT, see kernel/)
PANELDIR="$KDIR/drivers/gpu/drm/panel/msm8953-generated"
cp "$HERE/kernel/panel-lenovo-tb8704-innolux.c" "$PANELDIR/"
grep -q 'DRM_PANEL_LENOVO_TB8704_INNOLUX' "$PANELDIR/Kconfig" ||
	sed -i 's#^config DRM_PANEL_LENOVO_KUNTAO_549#config DRM_PANEL_LENOVO_TB8704_INNOLUX\n\ttristate "Lenovo TB-8704 Innolux NT51021B"\n\tdefault DRM_PANEL_MSM8953_GENERATED\n\n&#' "$PANELDIR/Kconfig"
grep -q 'panel-lenovo-tb8704-innolux.o' "$PANELDIR/Makefile" ||
	echo 'obj-$(CONFIG_DRM_PANEL_LENOVO_TB8704_INNOLUX) += panel-lenovo-tb8704-innolux.o' >> "$PANELDIR/Makefile"

export ARCH=arm64 CROSS_COMPILE=aarch64-linux-gnu-
make -C "$KDIR" -s defconfig msm8953.config no-unused-drivers.config lenovo-tb8704.config
make -C "$KDIR" -s -j"$JOBS" Image.gz qcom/msm8953-lenovo-tb8704.dtb modules
# modules for the full OS on microSD (tools/build-rootfs.sh puts them in the image)
rm -rf "$WORK/modstage"
make -C "$KDIR" -s INSTALL_MOD_PATH="$WORK/modstage" INSTALL_MOD_STRIP=1 modules_install
rm -f "$WORK"/modstage/lib/modules/*/build "$WORK"/modstage/lib/modules/*/source
tar -C "$WORK/modstage" -czf "$OUT/modules.tar.gz" lib
unset ARCH CROSS_COMPILE

# ---------- lk2nd ----------
if [ ! -d "$LKDIR/.git" ]; then
	git clone --depth 1 -b "$LK2ND_REF" "$LK2ND_REPO" "$LKDIR"
fi
grep -q 'lenovo,tb8704' "$LKDIR/lk2nd/device/dts/msm8953/msm8953-mtp.dts" ||
	git -C "$LKDIR" apply "$HERE/lk2nd-tb8704.patch"
make -C "$LKDIR" -s -j"$JOBS" TOOLCHAIN_PREFIX=arm-none-eabi- lk2nd-msm8953
cp "$LKDIR/build-lk2nd-msm8953/lk2nd.img" "$OUT/lk2nd.img"
[ -n "$MKBOOTIMG" ] || MKBOOTIMG="$LKDIR/lk2nd/scripts/mkbootimg"

# ---------- debug initramfs ----------
RD="$WORK/initramfs"
rm -rf "$RD" && mkdir -p "$RD/bin"
install -m 0755 "$BUSYBOX" "$RD/bin/busybox"
install -m 0755 "$HERE/initramfs/init" "$RD/init"
# restart straight into fastboot (busybox reboot cannot pass "bootloader")
aarch64-linux-gnu-gcc -static -Os -s -o "$RD/bin/reboot-bootloader" "$HERE/initramfs/reboot-bootloader.c"
(cd "$RD" && find . -print0 | cpio --null -o -H newc --quiet) | gzip -9 > "$OUT/initramfs.cpio.gz"

# ---------- Android boot image (kernel + appended DTB, booted by lk2nd) ----------
cat "$KDIR/arch/arm64/boot/Image.gz" "$KDIR/arch/arm64/boot/dts/qcom/msm8953-lenovo-tb8704.dtb" > "$OUT/Image.gz-dtb"
CMDLINE="console=tty0 consoleblank=0 fbcon=font:TER16x32 loglevel=7 clk_ignore_unused pd_ignore_unused rdinit=/init"
$MKBOOTIMG \
	--kernel "$OUT/Image.gz-dtb" \
	--ramdisk "$OUT/initramfs.cpio.gz" \
	--cmdline "$CMDLINE" \
	--base 0x80000000 --kernel_offset 0x00008000 --ramdisk_offset 0x01000000 \
	--tags_offset 0x00000100 --pagesize 2048 \
	-o "$OUT/orbit-boot.img"

# The unpacked kernel is placed at 0x80000000 and must end below the first no-map region
# (other-ext-region@83300000 in the DTS). Stage 2a once grew to 52.9 MiB, ran into it and
# the tablet silently reset into Android. Fail the build instead.
python3 - "$KDIR/arch/arm64/boot/Image" <<'PYEOF'
import struct, sys
size = struct.unpack_from('<Q', open(sys.argv[1], 'rb').read(64), 16)[0]
limit = 0x83300000 - 0x80000000
print(f"kernel image_size {size / 2**20:.1f} MiB, limit {limit / 2**20:.1f} MiB")
sys.exit(0 if size < limit - 4 * 2**20 else "kernel too large: it would overlap reserved memory at 0x83300000")
PYEOF

ls -la "$OUT"
sha256sum "$OUT/lk2nd.img" "$OUT/orbit-boot.img" "$OUT/modules.tar.gz"
