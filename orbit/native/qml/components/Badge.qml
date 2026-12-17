import QtQuick
import Orbit

Rectangle {
    property int count: 0
    property bool accent: false
    visible: count > 0
    implicitHeight: 18
    implicitWidth: Math.max(18, t.implicitWidth + 10)
    radius: 9
    color: accent ? Theme.accent : Theme.urgent
    Txt { id: t; anchors.centerIn: parent; text: count > 99 ? "99+" : count; font.pixelSize: 11; font.weight: Font.Bold; color: accent ? Theme.accentInk : Theme.badgeInk }
}
