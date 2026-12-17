import QtQuick
import Orbit

Row {
    id: b
    property int percent: 100
    property bool charging: false
    property color color: "white"
    spacing: 4
    Txt { text: b.percent + "%"; color: b.color; font.pixelSize: 12; anchors.verticalCenter: parent.verticalCenter }
    Item {
        width: 24; height: 12
        anchors.verticalCenter: parent.verticalCenter
        Rectangle { width: 21; height: 12; radius: 3; color: "transparent"; border.width: 1.2; border.color: b.color; opacity: 0.6 }
        Rectangle { x: 22; y: 4; width: 2; height: 4; radius: 1; color: b.color; opacity: 0.6 }
        Rectangle { x: 2; y: 2; height: 8; radius: 1.5; width: Math.max(1, 17 * b.percent / 100); color: b.charging ? Theme.success : b.percent <= 15 ? Theme.urgent : b.color }
        Icon { visible: b.charging; anchors.centerIn: parent; anchors.horizontalCenterOffset: -1; name: "bolt"; size: 10; stroke: 2; color: Theme.dark ? "#0a0c0f" : "#ffffff" }
    }
}
