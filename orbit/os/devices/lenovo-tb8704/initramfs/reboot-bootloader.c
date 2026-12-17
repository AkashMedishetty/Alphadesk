// SPDX-License-Identifier: GPL-2.0-only
/*
 * reboot-bootloader: restart into the bootloader's fastboot mode.
 *
 * busybox `reboot` cannot pass a restart reason. This calls reboot(2) with
 * LINUX_REBOOT_CMD_RESTART2 "bootloader"; the qcom-pon driver stores the
 * PM8953 reboot mode (mode-bootloader = <2>) so the stock bootloader stops
 * in fastboot instead of booting LineageOS.
 *
 * Usage: reboot-bootloader [reason]   (default "bootloader"; e.g. "recovery")
 * Built static for aarch64 by build.sh.
 */
#include <linux/reboot.h>
#include <stdio.h>
#include <sys/syscall.h>
#include <unistd.h>

int main(int argc, char **argv)
{
	const char *reason = argc > 1 ? argv[1] : "bootloader";

	sync();
	if (syscall(SYS_reboot, LINUX_REBOOT_MAGIC1, LINUX_REBOOT_MAGIC2,
		    LINUX_REBOOT_CMD_RESTART2, reason) < 0) {
		perror("reboot");
		return 1;
	}
	return 0;
}
