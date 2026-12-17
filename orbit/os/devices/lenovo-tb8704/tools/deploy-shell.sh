#!/bin/sh
# deploy-shell.sh — update Orbit OS on a running tablet (over the USB network) without reflashing:
# builds orbit/native for arm64 in Docker from the pushed branch, then installs the shell, the
# device service, the sway config, the Chromium extension and the launchers, and restarts them.
#   tools/deploy-shell.sh [--no-build] [--no-restart]
set -eu
BRANCH="${BRANCH:-claude/gracious-faraday-7zhjlf}"
CLONE="${CLONE:-$HOME/Orbit/Alphadesk}"
WORK="${WORK:-$HOME/Orbit/native-build}"
KEY="${KEY:-$HOME/Orbit/tb8704-port/ssh/id_ed25519}"
HOST="${HOST:-root@172.16.42.1}"
BUILD=1 RESTART=1
for a in "$@"; do
	case "$a" in --no-build) BUILD=0 ;; --no-restart) RESTART=0 ;; *) echo "unknown option $a" >&2; exit 2 ;; esac
done
SSH="ssh -i $KEY -o ConnectTimeout=6 -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o LogLevel=ERROR"
SCP="scp -i $KEY -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o LogLevel=ERROR"
log() { printf '[deploy] %s\n' "$*"; }

git -C "$CLONE" fetch --no-tags -q origin "$BRANCH"
REV="$(git -C "$CLONE" rev-parse "refs/remotes/origin/$BRANCH")"
rm -rf "$WORK/src" && mkdir -p "$WORK/src"
git -C "$CLONE" archive "$REV" orbit/native orbit/os/device | tar -x -C "$WORK/src"
log "source ${REV%"${REV#????????????}"}"

if [ "$BUILD" = 1 ]; then
	docker run --rm --platform linux/arm64 -v "$WORK:/w" alpine:edge sh -c '
		set -e
		apk add -q -U cmake samurai g++ binutils qt6-qtbase-dev qt6-qtdeclarative-dev qt6-qtwebsockets-dev qt6-qtshadertools-dev poppler-qt6-dev qt6-qtbase-private-dev >/dev/null
		rm -rf /tmp/b && cp -r /w/src /tmp/src
		cmake -S /tmp/src/orbit/native -B /tmp/b -G Ninja -DCMAKE_BUILD_TYPE=Release -Wno-dev >/dev/null
		ninja -C /tmp/b >/tmp/ninja.log 2>&1 || { tail -40 /tmp/ninja.log; exit 1; }
		strip /tmp/b/orbit && cp /tmp/b/orbit /w/orbit'
	log "built $(du -h "$WORK/orbit" | cut -f1)"
fi

D="$WORK/src/orbit/os/device"
$SSH "$HOST" 'rm -rf /tmp/orbit-deploy && mkdir -p /tmp/orbit-deploy'
$SCP -r "$WORK/orbit" "$D/orbit-shell" "$D/orbit-app" "$D/orbit-session" "$D/sway.conf" "$D/orbit-device.mjs" "$D/orbit-drop.mjs" "$D/whatsapp-panel" "$HOST:/tmp/orbit-deploy/"
$SSH "$HOST" 'set -e
cd /tmp/orbit-deploy
apk add -q qt6-qtbase qt6-qtdeclarative qt6-qtwebsockets qt6-qtsvg qt6-qtwayland qt6-qtmultimedia poppler-qt6 ffmpeg mpv yt-dlp bluez font-dejavu >/dev/null 2>&1 || echo "[tablet] apk add failed (offline?)"
install -m 0755 orbit /usr/local/bin/orbit
install -m 0755 orbit-shell /usr/local/bin/orbit-shell
install -m 0755 orbit-app /usr/local/bin/orbit-app
install -m 0755 orbit-session /usr/local/bin/orbit-session
install -m 0644 sway.conf /etc/orbit/sway.conf
install -m 0644 orbit-device.mjs /opt/orbit/device/orbit-device.mjs
install -m 0644 orbit-drop.mjs /opt/orbit/device/orbit-drop.mjs
# Orbit Drop (LocalSend): the same service definition as build-rootfs.sh, added once
if [ ! -x /etc/init.d/orbit-drop ]; then
	{
		echo "#!/sbin/openrc-run"
		echo "description=\"Orbit Drop (LocalSend: files and messages with nearby phones and computers)\""
		echo "supervisor=supervise-daemon"
		echo "command=/usr/bin/node"
		echo "command_args=\"/opt/orbit/device/orbit-drop.mjs\""
		echo "command_user=\"orbit:orbit\""
		echo "directory=\"/home/orbit\""
		echo "respawn_delay=2"
		echo "respawn_max=0"
		echo "output_log=/var/log/orbit/drop.log"
		echo "error_log=/var/log/orbit/drop.log"
		echo "export HOME=/home/orbit"
		echo "depend() { need localmount loopback; after networkmanager orbit-device; }"
		echo "start_pre() { mkdir -p /var/log/orbit; chown orbit:orbit /var/log/orbit; }"
	} > /etc/init.d/orbit-drop
	chmod 755 /etc/init.d/orbit-drop
	rc-update add orbit-drop default >/dev/null
fi
rm -rf /opt/orbit/whatsapp-panel && cp -r whatsapp-panel /opt/orbit/whatsapp-panel
mkdir -p /etc/orbit/apps.d /etc/orbit/scenes.d
# the hub reads the Claude key typed on the tablet (Settings → Assistant)
grep -q anthropic-key /etc/init.d/orbit-hub || sed -i "/export ORBIT_SETUP_SECRET/a\\
	if [ -s /var/lib/orbit-os/anthropic-key ]; then ANTHROPIC_API_KEY=\"\$(cat /var/lib/orbit-os/anthropic-key)\"; export ANTHROPIC_API_KEY; fi" /etc/init.d/orbit-hub
echo "[tablet] installed"'
if [ "$RESTART" = 1 ]; then
	$SSH "$HOST" 'rc-service orbit-device restart >/dev/null 2>&1; rc-service orbit-drop restart >/dev/null 2>&1; rc-service orbit-kiosk restart >/dev/null 2>&1; sleep 8; rc-service orbit-kiosk status; pgrep -fl /usr/local/bin/orbit | head -2'
fi
log "done"
