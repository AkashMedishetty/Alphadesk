import QtQuick
import Orbit

// Battery: a monoline capsule with a filled line; mono percentage.
Row {
    id: b
    property int percent: 100
    property bool charging: false
    property color color: Theme.text
    spacing: 6
    Txt { text: b.percent + "%"; color: b.color; font.family: Theme.mono; font.pixelSize: 11; anchors.verticalCenter: parent.verticalCenter }
    Item {
        width: 25; height: 12
        anchors.verticalCenter: parent.verticalCenter
        Rectangle { width: 23; height: 12; radius: 6; color: "transparent"; border.width: 1.5; border.color: b.color; opacity: 0.55 }
        Rectangle { x: 3; y: 3; height: 6; radius: 3; width: Math.max(6, 17 * b.percent / 100); color: b.charging ? Theme.success : b.percent <= 15 ? Theme.urgent : b.color }
        Rectangle { x: 24; y: 4; width: 2; height: 4; radius: 1; color: b.color; opacity: 0.55 }
    }
}
