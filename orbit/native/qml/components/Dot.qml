import QtQuick
import Orbit

// The brand dot. `pulse` breathes it (scale, not glow).
Rectangle {
    id: d
    property string tone: "accent"
    property bool pulse: false
    property int size: 8
    width: size
    height: size
    radius: size / 2
    color: tone === "" ? Theme.text3 : Theme.tone(tone)
    SequentialAnimation on scale {
        running: d.pulse && d.visible
        loops: Animation.Infinite
        NumberAnimation { to: 1.35; duration: 700; easing.type: Easing.OutQuad }
        NumberAnimation { to: 1; duration: 900; easing.type: Easing.OutBounce }
    }
}
