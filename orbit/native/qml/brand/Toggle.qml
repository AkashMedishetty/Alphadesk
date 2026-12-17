import QtQuick
import Orbit

// The brand toggle — "a capsule holding a circle reads as a toggle switched ON" (brand/BRIEF.md).
// The dot stretches toward where it is going and lands with a small settle.
Item {
    id: tg
    property bool checked: false
    signal toggled(bool on)
    implicitWidth: 52
    implicitHeight: 30
    readonly property real pad: 3
    readonly property real d: height - 2 * pad
    property real stretch: 0

    Rectangle {
        anchors.fill: parent
        radius: height / 2
        color: tg.checked ? Theme.strong : Theme.surface3
        Behavior on color { ColorAnimation { duration: Theme.med; easing.type: Theme.easeOut } }
    }
    Rectangle {
        id: knob
        y: tg.pad
        x: tg.checked ? tg.width - tg.pad - width : tg.pad
        width: tg.d + tg.stretch
        height: tg.d
        radius: height / 2
        color: tg.checked ? Theme.strongInk : "#FFFFFF"
        border.width: tg.checked ? 0 : 1
        border.color: Theme.line2
        Behavior on x { NumberAnimation { duration: Theme.slow; easing.type: Easing.OutBack; easing.overshoot: 1.6 } }
        Rectangle {
            // the spark: a blue dot inside the knob when on
            anchors.centerIn: parent
            width: tg.checked ? 8 : 0; height: width; radius: width / 2
            color: Theme.accent
            Behavior on width { NumberAnimation { duration: Theme.med; easing.type: Easing.OutBack } }
        }
    }
    SequentialAnimation {
        id: squash
        NumberAnimation { target: tg; property: "stretch"; to: 9; duration: 110; easing.type: Easing.OutQuad }
        NumberAnimation { target: tg; property: "stretch"; to: 0; duration: 300; easing.type: Easing.OutBack }
    }
    MouseArea {
        anchors.fill: parent
        anchors.margins: -8
        onClicked: { tg.checked = !tg.checked; squash.restart(); tg.toggled(tg.checked); }
    }
}
