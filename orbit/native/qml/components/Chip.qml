import QtQuick
import Orbit

// .chip — filter / tab chip; `checked` = aria-pressed.
Rectangle {
    id: c
    property string text: ""
    property bool checked: false
    property int badge: 0
    property string count: ""
    property bool dot: false
    signal clicked()
    implicitHeight: 44
    implicitWidth: row.implicitWidth + 28
    radius: 22
    color: checked ? Theme.text : "transparent"
    border.width: checked ? 0 : 1
    border.color: Theme.line2
    Row {
        id: row
        anchors.centerIn: parent
        spacing: 6
        Dot { visible: c.dot; tone: "live"; pulse: true; anchors.verticalCenter: parent.verticalCenter }
        Txt { text: c.text; color: c.checked ? Theme.bg : Theme.text2; font.pixelSize: Theme.tSm; font.weight: Font.Medium; anchors.verticalCenter: parent.verticalCenter }
        Txt { visible: c.count !== ""; text: c.count; color: c.checked ? Theme.bg : Theme.text3; opacity: 0.8; font.pixelSize: Theme.tXs; anchors.verticalCenter: parent.verticalCenter }
        Badge { count: c.badge; anchors.verticalCenter: parent.verticalCenter }
    }
    Press { onClicked: c.clicked() }
}
