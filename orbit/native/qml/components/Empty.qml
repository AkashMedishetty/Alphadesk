import QtQuick
import Orbit

// Empty state: one plain line under the brand's three dots (the last one is the spark).
// `icon` is kept for callers; the dots stand in for it.
Card {
    id: e
    property string icon: ""
    property string text: ""
    property bool bare: false
    default property alias extra: col.data
    color: bare ? "transparent" : Theme.surface
    border.width: bare ? 0 : 1
    width: parent ? parent.width : 0
    implicitHeight: col.implicitHeight + 2 * Theme.s7
    Column {
        id: col
        anchors.centerIn: parent
        width: parent.width - 2 * Theme.s4
        spacing: Theme.s3
        Row {
            anchors.horizontalCenter: parent.horizontalCenter
            spacing: 6
            Repeater {
                model: 3
                Rectangle { required property int index; width: 6; height: 6; radius: 3; color: index === 2 ? Theme.accent : Theme.line2 }
            }
        }
        Txt { text: e.text; color: Theme.text2; font.pixelSize: Theme.tSm + 1; width: parent.width; horizontalAlignment: Text.AlignHCenter }
    }
}
