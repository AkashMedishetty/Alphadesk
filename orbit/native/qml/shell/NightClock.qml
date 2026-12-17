import QtQuick
import Orbit
import "../js/time.js" as T

// Night clock scene: a dim, warm, flat bedside clock on night ink. The PhE mark breathes above the
// time; the whole group drifts to a new spot every 20 s (no burn-in). Tap to wake.
Rectangle {
    id: nc
    color: Theme.ink
    property double now: Date.now()
    readonly property int clockSize: Math.max(96, Math.min(160, Math.min(width / 4.2, height / 3.2)))
    onVisibleChanged: if (visible) { mark.play("breathe", false); drift(); }
    function drift() {
        nc.now = Date.now();
        mark.play("breathe", false);
        col.x = 40 + Math.random() * Math.max(0, nc.width - col.width - 80);
        col.y = 40 + Math.random() * Math.max(0, nc.height - col.height - 80);
    }
    Timer { interval: 20000; running: nc.visible; repeat: true; triggeredOnStart: true; onTriggered: nc.drift() }
    Column {
        id: col
        spacing: 14
        opacity: 0.55
        Behavior on x { NumberAnimation { duration: 2400; easing.type: Easing.InOutQuad } }
        Behavior on y { NumberAnimation { duration: 2400; easing.type: Easing.InOutQuad } }
        PheMark {
            id: mark
            width: nc.clockSize * 0.62
            color: Theme.warm
            dotColor: Theme.blue
            opacity: 0.7
            Component.onCompleted: play("breathe", true)
        }
        Row {
            spacing: 12
            Txt { id: clk; text: T.fmtClock(nc.now); color: Theme.warm; font.pixelSize: nc.clockSize; font.weight: Font.Medium; font.letterSpacing: -nc.clockSize * 0.05 }
            MonoLabel { text: T.fmtAmPm(nc.now); color: Theme.warm; opacity: 0.6; font.pixelSize: 15; anchors.baseline: clk.baseline }
        }
        MonoLabel { text: T.fmtLongDate(nc.now); color: Theme.warm; opacity: 0.6; font.pixelSize: 13 }
    }
    MouseArea { anchors.fill: parent; onClicked: Sys.wake() }
}
