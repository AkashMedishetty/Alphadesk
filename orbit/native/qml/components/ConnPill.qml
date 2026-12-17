import QtQuick
import Orbit

Pill {
    readonly property string st: Store.conn
    tone: st === "live" ? "success" : st === "offline" ? "urgent" : "warn"
    dot: true
    pulse: tone === "warn"
    text: st === "live" ? "Live" : st === "offline" ? "Offline" : st === "connecting" ? "Connecting" : "Reconnecting"
}
