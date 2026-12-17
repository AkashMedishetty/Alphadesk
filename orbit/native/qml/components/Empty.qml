import QtQuick
import Orbit

// .card.empty
Card {
    id: e
    property string icon: ""
    property string text: ""
    property bool bare: false
    default property alias extra: col.data
    color: bare ? "transparent" : Theme.surface
    border.width: bare ? 0 : 1
    width: parent ? parent.width : 0
    implicitHeight: col.implicitHeight + 2 * Theme.s8
    Column {
        id: col
        anchors.centerIn: parent
        width: parent.width - 2 * Theme.s4
        spacing: Theme.s2
        Icon { visible: e.icon !== ""; name: e.icon; size: 30; color: Theme.text3; opacity: 0.6; anchors.horizontalCenter: parent.horizontalCenter }
        Txt { text: e.text; color: Theme.text3; font.pixelSize: Theme.tSm; width: parent.width; horizontalAlignment: Text.AlignHCenter }
    }
}
