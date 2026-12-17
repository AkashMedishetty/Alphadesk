import QtQuick
import Orbit
import "../js/time.js" as T

// Night clock scene: black screen, dim large clock that drifts slowly (no burn-in). Tap to wake.
Rectangle {
    id: nc
    color: "black"
    property double now: Date.now()
    Timer { interval: 20000; running: nc.visible; repeat: true; triggeredOnStart: true; onTriggered: { nc.now = Date.now(); col.x = 40 + Math.random() * Math.max(0, nc.width - col.width - 80); col.y = 40 + Math.random() * Math.max(0, nc.height - col.height - 80); } }
    Column {
        id: col
        Txt { text: T.fmtClock(nc.now); color: "#6b4a3a"; font.pixelSize: 150; font.weight: Font.Light; font.letterSpacing: -6 }
        Txt { text: T.fmtLongDate(nc.now); color: "#4a3329"; font.pixelSize: Theme.tLg; anchors.horizontalCenter: parent.horizontalCenter }
    }
    MouseArea { anchors.fill: parent; onClicked: Sys.wake() }
}
