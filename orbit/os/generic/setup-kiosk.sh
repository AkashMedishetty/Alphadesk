#!/usr/bin/env bash
# Orbit kiosk on any Debian / Ubuntu / Raspberry Pi OS machine (old laptop, Pi 4/5, mini PC).
# Boots to a full-screen Orbit client on tty1: systemd starts cage (Wayland kiosk compositor) as the
# unprivileged user "orbit" with a logind session (that is the autologin), cage runs cog (WPE WebKit)
# or, if cog is unavailable, Chromium in --kiosk mode. Restart=always is the watchdog.
#
#   sudo ./setup-kiosk.sh --url https://orbit.example.com          # install / update (idempotent)
#   sudo ./setup-kiosk.sh --url https://… --browser chromium       # force Chromium
#   sudo ./setup-kiosk.sh --uninstall
#
# Options:
#   --url URL           Orbit hub URL (required for install; stored in /etc/orbit-kiosk.conf)
#   --browser B         auto (default: cog if installable, else chromium) | cog | chromium
#   --user NAME         kiosk user (default: orbit)
#   --rotate DEG        0 | 90 | 180 | 270 (applied with wlr-randr when available)
#   --no-zram           do not install/configure zram swap
#   --no-start          enable for next boot but do not switch tty1 now
#   --uninstall         remove the service, PAM file, launcher and config (keeps the user)
set -euo pipefail

KIOSK_USER="orbit"
URL=""
BROWSER="auto"
ROTATE=""
ZRAM=1
START=1
UNINSTALL=0

CONF=/etc/orbit-kiosk.conf
LAUNCHER=/usr/local/bin/orbit-kiosk-session
UNIT=/etc/systemd/system/orbit-kiosk.service
PAM_FILE=/etc/pam.d/orbit-kiosk
SYSCTL=/etc/sysctl.d/90-orbit.conf

log() { printf '\033[1;34m[orbit]\033[0m %s\n' "$*"; }
die() { printf '\033[1;31m[orbit]\033[0m %s\n' "$*" >&2; exit 1; }

usage() { sed -n '2,24p' "$0" | sed 's/^# \{0,1\}//'; }

while [ $# -gt 0 ]; do
	case "$1" in
	--url) URL="${2:-}"; shift 2 ;;
	--url=*) URL="${1#*=}"; shift ;;
	--browser) BROWSER="${2:-}"; shift 2 ;;
	--browser=*) BROWSER="${1#*=}"; shift ;;
	--user) KIOSK_USER="${2:-}"; shift 2 ;;
	--user=*) KIOSK_USER="${1#*=}"; shift ;;
	--rotate) ROTATE="${2:-}"; shift 2 ;;
	--rotate=*) ROTATE="${1#*=}"; shift ;;
	--no-zram) ZRAM=0; shift ;;
	--no-start) START=0; shift ;;
	--uninstall) UNINSTALL=1; shift ;;
	-h | --help) usage; exit 0 ;;
	*) die "Unknown option: $1 (see --help)" ;;
	esac
done

[ "$(id -u)" -eq 0 ] || die "Run as root: sudo $0 $*"
command -v apt-get >/dev/null || die "This script supports Debian, Ubuntu and Raspberry Pi OS (apt-get not found)"
command -v systemctl >/dev/null || die "systemd is required"

# ── uninstall ────────────────────────────────────────────────────────────────
if [ "$UNINSTALL" -eq 1 ]; then
	systemctl disable --now orbit-kiosk.service 2>/dev/null || true
	rm -f "$UNIT" "$PAM_FILE" "$LAUNCHER" "$SYSCTL"
	systemctl daemon-reload
	systemctl enable getty@tty1.service 2>/dev/null || true
	log "Removed the Orbit kiosk service. Config kept at $CONF (delete it if you like); user '$KIOSK_USER' kept."
	exit 0
fi

# ── validate input ───────────────────────────────────────────────────────────
if [ -z "$URL" ] && [ -r "$CONF" ]; then
	# re-run without --url keeps the existing URL
	URL="$(sed -n 's/^ORBIT_URL="\(.*\)"$/\1/p' "$CONF" | head -n1)"
fi
[ -n "$URL" ] || die "--url is required, e.g. --url https://orbit.example.com"
case "$URL" in
http://* | https://*) ;;
*) die "--url must start with https:// (or http:// on a trusted LAN)" ;;
esac
case "$URL" in *'"'* | *\\* | *'`'* | *'$'* | *' '*) die "--url contains characters that are not allowed" ;; esac
case "$BROWSER" in auto | cog | chromium) ;; *) die "--browser must be auto, cog or chromium" ;; esac
case "$ROTATE" in "" | 0 | 90 | 180 | 270) ;; *) die "--rotate must be 0, 90, 180 or 270" ;; esac
[[ "$KIOSK_USER" =~ ^[a-z_][a-z0-9_-]{0,31}$ ]] || die "--user must be a valid lowercase user name"

export DEBIAN_FRONTEND=noninteractive

pkg_available() { apt-cache show "$1" >/dev/null 2>&1; }
pkg_installed() { [[ "$(dpkg-query -W -f='${Status}' "$1" 2>/dev/null)" == *"ok installed"* ]]; }
install_pkgs() {
	local missing=()
	local p
	for p in "$@"; do pkg_installed "$p" || missing+=("$p"); done
	if [ "${#missing[@]}" -gt 0 ]; then
		log "Installing: ${missing[*]}"
		apt-get install -y --no-install-recommends "${missing[@]}"
	fi
}

# ── packages ─────────────────────────────────────────────────────────────────
log "Updating package lists"
apt-get update -qq

pkg_available cage || die "Package 'cage' is not available in your apt sources (needs Debian 11+, Ubuntu 22.04+ or Raspberry Pi OS bookworm)"
install_pkgs cage dbus-user-session fonts-dejavu-core fonts-noto-color-emoji ca-certificates wget
if pkg_available wlr-randr; then install_pkgs wlr-randr; fi

CHROMIUM_BIN=""
if [ "$BROWSER" = "auto" ] || [ "$BROWSER" = "cog" ]; then
	if pkg_available cog; then
		install_pkgs cog
		BROWSER="cog"
	elif [ "$BROWSER" = "cog" ]; then
		die "Package 'cog' is not available here; use --browser chromium"
	else
		BROWSER="chromium"
	fi
fi
if [ "$BROWSER" = "chromium" ]; then
	# Debian / newer Raspberry Pi OS: "chromium"; older Pi OS: "chromium-browser" (Ubuntu's is a snap shim).
	if pkg_available chromium; then
		install_pkgs chromium
		CHROMIUM_BIN="$(command -v chromium)"
	elif pkg_available chromium-browser; then
		install_pkgs chromium-browser
		CHROMIUM_BIN="$(command -v chromium-browser)"
	else
		die "Neither cog nor chromium is installable from your apt sources"
	fi
	if [ -n "$CHROMIUM_BIN" ] && grep -qs snap "$CHROMIUM_BIN"; then
		log "Note: Chromium here is a snap; it works under cage but starts slower and uses more RAM than cog."
	fi
fi
log "Browser: $BROWSER"

# ── kiosk user ───────────────────────────────────────────────────────────────
if ! id "$KIOSK_USER" >/dev/null 2>&1; then
	log "Creating user $KIOSK_USER"
	useradd --create-home --shell /usr/sbin/nologin --comment "Orbit kiosk" "$KIOSK_USER"
	passwd -l "$KIOSK_USER" >/dev/null
fi
for g in video render input audio; do
	if getent group "$g" >/dev/null; then usermod -aG "$g" "$KIOSK_USER"; fi
done

# ── config (keeps user edits to other keys; URL/BROWSER/ROTATE are rewritten) ─
write_conf_key() {
	# Pure-bash rewrite (no sed): values such as URLs with & or | are copied literally.
	local key="$1" value="$2" line found=0 tmp
	touch "$CONF"
	tmp="$(mktemp "${CONF}.XXXXXX")"
	while IFS= read -r line || [ -n "$line" ]; do
		if [[ "$line" == "${key}="* ]]; then
			printf '%s="%s"\n' "$key" "$value"
			found=1
		else
			printf '%s\n' "$line"
		fi
	done <"$CONF" >"$tmp"
	[ "$found" -eq 1 ] || printf '%s="%s"\n' "$key" "$value" >>"$tmp"
	mv "$tmp" "$CONF"
}
if [ ! -s "$CONF" ]; then
	cat >"$CONF" <<'EOF'
# /etc/orbit-kiosk.conf — read by /usr/local/bin/orbit-kiosk-session.
# Apply changes with: sudo systemctl restart orbit-kiosk
# Extra flags (verify with `cog --help` / `chromium --help`):
ORBIT_COG_ARGS=""
ORBIT_CHROMIUM_ARGS=""
EOF
fi
write_conf_key ORBIT_URL "$URL"
write_conf_key ORBIT_BROWSER "$BROWSER"
write_conf_key ORBIT_ROTATE "$ROTATE"
write_conf_key ORBIT_CHROMIUM_BIN "$CHROMIUM_BIN"
chmod 0644 "$CONF"

# ── launcher (runs inside cage as the kiosk user) ────────────────────────────
cat >"$LAUNCHER" <<'EOF'
#!/bin/sh
# Orbit kiosk session (generated by setup-kiosk.sh). Runs inside cage as the kiosk user.
set -u
# shellcheck source=/dev/null
. /etc/orbit-kiosk.conf
: "${ORBIT_URL:?ORBIT_URL not set in /etc/orbit-kiosk.conf}"
: "${ORBIT_BROWSER:=cog}" "${ORBIT_ROTATE:=}" "${ORBIT_COG_ARGS:=}" "${ORBIT_CHROMIUM_ARGS:=}" "${ORBIT_CHROMIUM_BIN:=chromium}"

if [ -n "$ORBIT_ROTATE" ] && [ "$ORBIT_ROTATE" != "0" ] && command -v wlr-randr >/dev/null 2>&1; then
	out="$(wlr-randr | awk 'NR==1{print $1}')"
	[ -n "$out" ] && wlr-randr --output "$out" --transform "$ORBIT_ROTATE"
fi

# Wait up to 30 s for the hub so the first page is not an error page (the client caches offline).
origin="$(printf '%s' "$ORBIT_URL" | sed -E 's|^(https?://[^/?#]+).*|\1|')"
i=0
while [ "$i" -lt 30 ] && ! wget -q -T 3 -O /dev/null "$origin/api/health"; do
	i=$((i + 3)); sleep 3
done

# Intentional word splitting of the *_ARGS variables (several flags).
# shellcheck disable=SC2086
if [ "$ORBIT_BROWSER" = "chromium" ]; then
	exec "$ORBIT_CHROMIUM_BIN" --kiosk --ozone-platform=wayland --noerrdialogs --disable-infobars \
		--no-first-run --disable-session-crashed-bubble --disable-features=Translate,MediaRouter \
		--check-for-update-interval=31536000 --overscroll-history-navigation=0 \
		$ORBIT_CHROMIUM_ARGS "$ORBIT_URL"
fi
export COG_PLATFORM_WL_VIEW_FULLSCREEN=1
exec cog --platform=wl $ORBIT_COG_ARGS "$ORBIT_URL"
EOF
chmod 0755 "$LAUNCHER"

# ── PAM + systemd unit: logind session on tty1 for the kiosk user (autologin) ─
cat >"$PAM_FILE" <<'EOF'
# PAM stack for the Orbit kiosk session (no password: the service starts it, nobody logs in).
auth     required pam_unix.so nullok
account  required pam_unix.so
session  required pam_unix.so
session  required pam_systemd.so
EOF

cat >"$UNIT" <<EOF
# Generated by orbit/os/generic/setup-kiosk.sh
[Unit]
Description=Orbit kiosk (cage + $BROWSER) on tty1
After=systemd-user-sessions.service plymouth-quit-wait.service network-online.target
Wants=network-online.target dbus.socket systemd-logind.service
After=dbus.socket systemd-logind.service
Conflicts=getty@tty1.service
After=getty@tty1.service
ConditionPathExists=/dev/tty0

[Service]
Type=simple
User=$KIOSK_USER
PAMName=orbit-kiosk
WorkingDirectory=~
TTYPath=/dev/tty1
TTYReset=yes
TTYVHangup=yes
TTYVTDisallocate=yes
StandardInput=tty-fail
StandardOutput=journal
StandardError=journal
UtmpIdentifier=tty1
UtmpMode=user
Environment=WLR_LIBINPUT_NO_DEVICES=1
ExecStart=/usr/bin/cage -d -- $LAUNCHER
# Watchdog: restart whenever cage or the browser exits or crashes
Restart=always
RestartSec=3

[Install]
WantedBy=graphical.target
EOF

# ── performance: zram swap + sysctl ─────────────────────────────────────────
if [ "$ZRAM" -eq 1 ]; then
	if pkg_available zram-tools; then
		install_pkgs zram-tools
		ZCONF=/etc/default/zramswap
		if ! grep -q '^# orbit-kiosk' "$ZCONF" 2>/dev/null; then
			{
				echo '# orbit-kiosk: 1 GiB zstd compressed swap in RAM'
				echo 'ALGO=zstd'
				echo 'SIZE=1024'
				echo 'PRIORITY=100'
			} >>"$ZCONF"
		fi
		systemctl enable zramswap.service >/dev/null 2>&1 || true
		systemctl restart zramswap.service >/dev/null 2>&1 || log "zramswap did not start now; it will at next boot"
	else
		log "zram-tools not available; skipping zram (Raspberry Pi OS may already use zram via rpi-swap)"
	fi
	cat >"$SYSCTL" <<'EOF'
# Orbit kiosk: memory tuning for zram swap (see orbit/os/pmaports/orbit-kiosk/90-orbit.conf)
vm.swappiness = 100
vm.page-cluster = 0
vm.vfs_cache_pressure = 50
vm.dirty_background_ratio = 5
vm.dirty_ratio = 10
EOF
	sysctl -q -p "$SYSCTL" || true
fi

# ── enable ───────────────────────────────────────────────────────────────────
systemctl daemon-reload
systemctl set-default graphical.target >/dev/null
systemctl enable orbit-kiosk.service >/dev/null
if [ "$START" -eq 1 ]; then
	log "Starting the kiosk on tty1"
	systemctl restart orbit-kiosk.service
fi

log "Done. Orbit opens full-screen on boot: $URL"
log "Change settings in $CONF, then: sudo systemctl restart orbit-kiosk"
log "Logs: journalctl -u orbit-kiosk -f    ·    Remove: sudo $0 --uninstall"
