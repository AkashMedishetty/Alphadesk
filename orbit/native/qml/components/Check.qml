import QtQuick
import Orbit

// Done toggle: a ring that fills with a violet dot (the dot lands with a small bounce).
Item {
    id: c
    property bool on: false
    signal clicked()
    width: 24
    height: 24
    Rectangle { anchors.fill: parent; radius: width / 2; color: "transparent"; border.width: 2; border.color: c.on ? Theme.strong : Theme.line2 }
    Rectangle {
        anchors.centerIn: parent
        width: c.on ? 12 : 0; height: width; radius: width / 2
        color: Theme.accent
        Behavior on width { NumberAnimation { duration: Theme.med; easing.type: Easing.OutBack; easing.overshoot: 2 } }
    }
    MouseArea { anchors.fill: parent; anchors.margins: -10; onClicked: c.clicked() }
}
