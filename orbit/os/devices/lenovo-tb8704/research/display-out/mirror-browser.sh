#!/bin/sh
# mirror-browser.sh start|stop — show the tablet's screen in any browser on the LAN
# (wayvnc + noVNC, draft, see ../DISPLAY-OUT.md). Run as the session user (needs the sway socket).
# apk add wayvnc novnc
export XDG_RUNTIME_DIR=${XDG_RUNTIME_DIR:-/run/orbit-xdg}
PORT_WS=5901      # wayvnc websocket
PORT_HTTP=6080    # noVNC static files
NOVNC=$(for d in /usr/share/novnc /usr/share/webapps/novnc /usr/lib/novnc; do [ -f $d/vnc.html ] && echo $d && break; done)
case "$1" in
start)
	SOCK=$(ls $XDG_RUNTIME_DIR/sway-ipc.*.sock 2>/dev/null | head -1)
	# wayvnc speaks WebSocket itself (-w); noVNC connects directly, no websockify needed.
	# Add -C <config with enable_auth/username/password/certs> before using it outside a trusted LAN.
	SWAYSOCK=$SOCK wayvnc -w -o DSI-1 --max-fps=15 0.0.0.0 $PORT_WS &
	echo $! > $XDG_RUNTIME_DIR/wayvnc.pid
	( cd "$NOVNC" && busybox httpd -f -p $PORT_HTTP ) &
	echo $! > $XDG_RUNTIME_DIR/novnc-httpd.pid
	IP=$(ip -4 -o addr show wlan0 | awk '{print $4}' | cut -d/ -f1)
	echo "open http://$IP:$PORT_HTTP/vnc.html?host=$IP&port=$PORT_WS&autoconnect=1&resize=scale&view_only=1"
	;;
stop)
	kill "$(cat $XDG_RUNTIME_DIR/wayvnc.pid)" "$(cat $XDG_RUNTIME_DIR/novnc-httpd.pid)" 2>/dev/null
	;;
*) echo "usage: $0 start|stop"; exit 1 ;;
esac
