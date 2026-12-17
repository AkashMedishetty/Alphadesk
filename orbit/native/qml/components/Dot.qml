import QtQuick
import Orbit

Rectangle {
    property string tone: ""
    property bool pulse: false
    width: 8
    height: 8
    radius: 4
    color: tone === "" ? Theme.text3 : Theme.tone(tone)
    SequentialAnimation on opacity {
        running: pulse
        loops: Animation.Infinite
        NumberAnimation { to: 0.35; duration: 800; easing.type: Easing.InOutSine }
        NumberAnimation { to: 1; duration: 800; easing.type: Easing.InOutSine }
    }
}
