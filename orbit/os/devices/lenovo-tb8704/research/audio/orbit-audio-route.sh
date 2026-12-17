#!/bin/sh
# orbit-audio-route — keeps the speaker tuning chain (60-orbit-speaker-tuning.conf) right for
# what is playing: speaker preset while the speakers are used, flat while headphones are in,
# and the stereo image turned with the screen. Draft, see research/AUDIO.md.
#
#   orbit-audio-route.sh watch                 follow the headphone jack (run from the sway session)
#   orbit-audio-route.sh preset speaker|flat   apply once
#   orbit-audio-route.sh orientation landscape|landscape-flipped|portrait|portrait-flipped
#
# Runs as the session user (needs XDG_RUNTIME_DIR for pw-cli). Needs alsa-utils, pipewire-tools.
export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/orbit-xdg}"
STATE="$XDG_RUNTIME_DIR/orbit-audio"
mkdir -p "$STATE"
W="${ORBIT_AUDIO_WIDTH:-0.25}"   # stereo width for landscape (0 = off)

card() { awk '/lenovo-tb8704/ {print $1; exit}' /proc/asound/cards; }
chain_id() {
	pw-cli ls Node 2>/dev/null | awk '/^\tid /{id=$2} /node.name = "effect_input.orbit_speakers"/{sub(",","",id); print id; exit}'
}
setp() { # setp "name:Port" value ...
	id=$(chain_id)
	[ -n "$id" ] || { echo "orbit-audio-route: tuning chain not loaded" >&2; return 1; }
	p=""
	while [ $# -ge 2 ]; do p="$p \"$1\" $2"; shift 2; done
	pw-cli set-param "$id" Props "{ params = [ $p ] }" >/dev/null
}

width() { # width L1 L2 R1 R2  (wideL: In1=L In2=R, wideR: In1=R In2=L)
	setp "wideL:Gain 1" "$1" "wideL:Gain 2" "$2" "wideR:Gain 1" "$3" "wideR:Gain 2" "$4"
}

orientation() {
	echo "$1" > "$STATE/orientation"
	[ "$(cat "$STATE/preset" 2>/dev/null)" = flat ] && { width 1 0 1 0; return; }
	a=$(awk -v w="$W" 'BEGIN{print 1+w}'); b=$(awk -v w="$W" 'BEGIN{print -w}')
	case "$1" in
	landscape) width "$a" "$b" "$a" "$b" ;;
	landscape-flipped) width "$b" "$a" "$b" "$a" ;; # swap left/right
	portrait | portrait-flipped) width 0.5 0.5 0.5 0.5 ;; # speakers are top/bottom: mono
	*) echo "unknown orientation $1" >&2; return 1 ;;
	esac
}

preset() {
	echo "$1" > "$STATE/preset"
	case "$1" in
	speaker)
		setp "hp1L:Freq" 160 "hp2L:Freq" 160 "hp1R:Freq" 160 "hp2R:Freq" 160 \
			"bodyL:Gain" 4 "bodyR:Gain" 4 "boxL:Gain" -2 "boxR:Gain" -2 \
			"harshL:Gain" -1.5 "harshR:Gain" -1.5 "airL:Gain" 4 "airR:Gain" 4 "limiter:gain" 3
		orientation "$(cat "$STATE/orientation" 2>/dev/null || echo landscape)"
		;;
	flat)
		setp "hp1L:Freq" 10 "hp2L:Freq" 10 "hp1R:Freq" 10 "hp2R:Freq" 10 \
			"bodyL:Gain" 0 "bodyR:Gain" 0 "boxL:Gain" 0 "boxR:Gain" 0 \
			"harshL:Gain" 0 "harshR:Gain" 0 "airL:Gain" 0 "airR:Gain" 0 "limiter:gain" 0
		width 1 0 1 0
		;;
	*) echo "unknown preset $1" >&2; return 1 ;;
	esac
}

jack_in() {
	amixer -c "$(card)" cget iface=CARD,name='Headphone Jack' 2>/dev/null | grep -q ': values=on'
}

case "$1" in
preset) preset "$2" ;;
orientation) orientation "$2" ;;
watch)
	# wait for PipeWire and the chain, then follow the jack (alsactl monitor is event driven)
	i=0
	until [ -n "$(chain_id)" ] || [ $i -ge 60 ]; do i=$((i + 1)); sleep 1; done
	if jack_in; then preset flat; else preset speaker; fi
	alsactl monitor "$(card)" 2>/dev/null | while read -r line; do
		case "$line" in
		*"Headphone Jack"*) if jack_in; then preset flat; else preset speaker; fi ;;
		esac
	done
	;;
*) sed -n '2,10p' "$0"; exit 1 ;;
esac
