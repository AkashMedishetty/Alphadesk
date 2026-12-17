#!/bin/sh
# orbit-led.sh — notification LED helper (draft, see ../LED.md). Root only (sysfs).
#   orbit-led.sh red|green|blue on|off|blink|breathe
#   orbit-led.sh charging          red follows the charger (power-supply trigger)
#   orbit-led.sh off               everything off
#   orbit-led.sh list
# LED names come from the DT (color + function): green:status (gpio-leds on PMI8950 MPP2),
# blue:status (LPG PWM -> DTEST2 -> MPP4), red:charging (charger CHG_LED, leds-atc).
L=/sys/class/leds
dev() { case "$1" in red) echo "$L/red:charging" ;; green) echo "$L/green:status" ;; blue) echo "$L/blue:status" ;; esac; }
set_mode() { # set_mode <dir> <mode>
	d=$1
	[ -d "$d" ] || { echo "no LED $d"; return 1; }
	max=$(cat "$d/max_brightness")
	case "$2" in
	on) echo none > "$d/trigger"; echo "$max" > "$d/brightness" ;;
	off) echo none > "$d/trigger"; echo 0 > "$d/brightness" ;;
	blink) echo timer > "$d/trigger"; echo 100 > "$d/delay_on"; echo 1900 > "$d/delay_off" ;;
	breathe)
		# software pattern: ramp up 1 s, down 1 s, dark 1 s (pattern trigger, CONFIG_LEDS_TRIGGER_PATTERN)
		echo pattern > "$d/trigger" &&
			echo "0 1000 $max 1000 0 1000 0 0" > "$d/pattern" || set_mode "$d" blink
		;;
	esac
}
case "$1" in
red | green | blue) set_mode "$(dev "$1")" "${2:-on}" ;;
charging)
	d=$(dev red)
	t=$(tr ' ' '\n' < "$d/trigger" | tr -d '[]' | grep -E 'charging-or-full$|charging$' | head -1)
	[ -n "$t" ] && echo "$t" > "$d/trigger" && echo "red follows $t"
	;;
off) for c in red green blue; do set_mode "$(dev $c)" off 2>/dev/null; done ;;
list) for d in $L/*; do printf '%-22s max=%-4s trigger=%s\n' "${d##*/}" "$(cat $d/max_brightness)" "$(grep -o '\[[^]]*\]' $d/trigger)"; done ;;
*) sed -n '2,8p' "$0"; exit 1 ;;
esac
