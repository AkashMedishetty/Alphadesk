import QtQuick
import Orbit

// Transfer progress in the brand's line-and-dot: a hairline track, a round-capped line filling
// it, and the dot riding the head. `waiting` sends the dot back and forth (not started yet).
Item {
    id: lp
    property real value: 0
    property bool waiting: false
    property color color: Theme.accent
    readonly property real d: 10
    implicitHeight: d
    Rectangle { anchors.verticalCenter: parent.verticalCenter; width: parent.width; height: 2; radius: 1; color: Theme.line2 }
    Rectangle {
        visible: !lp.waiting
        anchors.verticalCenter: parent.verticalCenter
        width: dot.x + lp.d / 2
        height: 2
        radius: 1
        color: lp.color
    }
    Rectangle {
        id: dot
        anchors.verticalCenter: parent.verticalCenter
        width: lp.d; height: lp.d; radius: lp.d / 2
        color: lp.color
        x: lp.waiting ? 0 : Math.max(0, Math.min(1, lp.value)) * (lp.width - lp.d)
        Behavior on x { enabled: !lp.waiting; NumberAnimation { duration: Theme.med; easing.type: Easing.OutQuint } }
        SequentialAnimation on x {
            running: lp.waiting && lp.visible
            loops: Animation.Infinite
            NumberAnimation { from: 0; to: Math.max(0, lp.width * 0.35 - lp.d); duration: 700; easing.type: Easing.InOutQuad }
            NumberAnimation { to: 0; duration: 700; easing.type: Easing.OutBounce }
        }
    }
}
