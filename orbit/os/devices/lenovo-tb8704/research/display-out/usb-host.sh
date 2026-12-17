#!/bin/sh
# usb-host.sh on|off|status — force the USB-C port into host mode (draft, see ../DISPLAY-OUT.md)
#
# Plan A: no Type-C driver. Downstream, the TUSB422 driver signals "host" to the PMI8950 charger
# by pulling its USB_ID line through PM8953 GPIO 8 ("ti,usb-id = <&pm8953_gpios 8 0>").
# With patch 0004 (smbchg <-> dwc3 role switch link) the mainline smbchg driver then switches dwc3
# to host and turns on the OTG 5 V boost. GPIO 8 is line 7 of the PM8953 GPIO chip.
# Needs libgpiod 2.x (apk add libgpiod). Root only.
PIDFILE=/run/orbit-usb-host.pid
chip() { gpiodetect | awk '/c000\.gpio|pm8953/ && /\(8 lines\)/ {print $1; exit}'; }
case "$1" in
on)
	[ -f $PIDFILE ] && kill "$(cat $PIDFILE)" 2>/dev/null
	C=$(chip); [ -n "$C" ] || { echo "PM8953 GPIO chip not found (gpiodetect)"; exit 1; }
	gpioset -c "$C" 7=0 & echo $! > $PIDFILE   # holds the line low while it runs
	sleep 2
	;;
off)
	[ -f $PIDFILE ] && kill "$(cat $PIDFILE)" 2>/dev/null; rm -f $PIDFILE
	sleep 2
	;;
status) ;;
*) echo "usage: $0 on|off|status"; exit 1 ;;
esac
echo "role: $(cat /sys/class/usb_role/*/role 2>/dev/null)"
for r in /sys/class/regulator/regulator.*; do
	[ "$(cat $r/name 2>/dev/null)" = otg-vbus ] && echo "otg-vbus: $(cat $r/state)"
done
lsusb 2>/dev/null | head -20
