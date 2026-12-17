import QtQuick
import Orbit

// Round done-toggle (.chk).
Rectangle {
    id: c
    property bool on: false
    signal clicked()
    width: 26
    height: 26
    radius: 13
    color: on ? Theme.success : "transparent"
    border.width: on ? 0 : 2
    border.color: Theme.line2
    Icon { anchors.centerIn: parent; visible: c.on; name: "check"; size: 14; stroke: 2.6; color: Theme.dark ? "#0a0c0f" : "#ffffff" }
    MouseArea { anchors.fill: parent; anchors.margins: -10; onClicked: c.clicked() }
}
