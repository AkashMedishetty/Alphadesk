import QtQuick
import Orbit

Rectangle {
    id: it
    property string label
    property string icon
    property bool active: false
    property int badge: 0
    property bool accentBadge: false
    property bool tight: false
    signal clicked()
    width: 64
    height: tight ? 50 : 58
    radius: Theme.rSm
    color: active ? Theme.surface2 : "transparent"
    Column {
        anchors.centerIn: parent
        spacing: tight ? 2 : 4
        Item {
            width: tight ? 20 : 22; height: width
            anchors.horizontalCenter: parent.horizontalCenter
            Icon { name: it.icon; size: parent.width; color: it.active ? Theme.accent : Theme.text3 }
            Badge { count: it.badge; accent: it.accentBadge; x: 14; y: -6 }
        }
        Txt { text: it.label; anchors.horizontalCenter: parent.horizontalCenter; color: it.active ? Theme.text : Theme.text3; font.pixelSize: it.tight ? 10 : 10.5; font.weight: Font.DemiBold }
    }
    Press { onClicked: it.clicked() }
}
