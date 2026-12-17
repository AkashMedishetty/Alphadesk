import QtQuick
import Orbit

// Volume: a capsule at the right edge holding the vertical line-and-dot slider.
Rectangle {
    id: osd
    property double now: Date.now()
    Timer { interval: 250; running: Date.now() - Sys.volumeShownAt < 2500; repeat: true; onTriggered: osd.now = Date.now() }
    readonly property bool shown: Math.max(osd.now, Date.now()) - Sys.volumeShownAt < 1800
    opacity: shown ? 1 : 0
    visible: opacity > 0
    x: shown ? 0 : 24
    Behavior on opacity { NumberAnimation { duration: Theme.med } }
    Behavior on x { NumberAnimation { duration: Theme.slow; easing.type: Easing.OutBack } }
    width: 56
    height: 236
    radius: 28
    color: Theme.surface
    border.width: 1
    border.color: Theme.line
    LineSlider {
        x: (parent.width - width) / 2
        y: 20
        width: 30
        height: 160
        vertical: true
        dot: 20
        value: Sys.volume / 100
        onMoved: function (v) { Sys.volume = Math.round(v * 100); Sys.volumeShownAt = Date.now(); Store.device("POST", "/volume", { percent: Sys.volume }).then(null, function () {}); }
    }
    MonoLabel { anchors.bottom: parent.bottom; anchors.bottomMargin: 18; anchors.horizontalCenter: parent.horizontalCenter; text: Sys.volume; color: Theme.text }
}
