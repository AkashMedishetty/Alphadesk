import QtQuick
import Orbit

// Count capsule in electric blue (urgent counts in red).
Rectangle {
    property int count: 0
    property bool accent: true
    visible: count > 0
    implicitHeight: 18
    implicitWidth: Math.max(18, t.implicitWidth + 10)
    radius: 9
    color: accent ? Theme.accent : Theme.urgent
    Txt { id: t; anchors.centerIn: parent; text: count > 99 ? "99+" : count; font.pixelSize: 11; font.family: Theme.mono; font.weight: Font.Medium; color: "#FFFFFF" }
}
