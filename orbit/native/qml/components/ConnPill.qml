import QtQuick
import Orbit

// The hub connection as a status capsule: live is the blue spark, trouble is warm or red.
Pill {
    readonly property string st: Store.conn
    tone: st === "live" ? "accent" : st === "offline" ? "urgent" : "warn"
    dot: true
    pulse: tone === "warn"
    text: st === "live" ? "Live" : st === "offline" ? "Offline" : st === "connecting" ? "Connecting" : "Reconnecting"
}
