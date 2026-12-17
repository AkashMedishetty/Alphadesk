import QtQuick
import Orbit

// Filter / segment capsule. Selected = violet capsule with warm text (the toggle switched on).
Rectangle {
    id: c
    property string text: ""
    property bool checked: false
    property int badge: 0
    property string count: ""
    property bool dot: false
    signal clicked()
    implicitHeight: 38
    implicitWidth: row.implicitWidth + 30
    radius: height / 2
    color: checked ? Theme.strong : "transparent"
    border.width: checked ? 0 : 1
    border.color: Theme.line2
    Behavior on color { ColorAnimation { duration: Theme.fast } }
    Row {
        id: row
        anchors.centerIn: parent
        spacing: 7
        Dot { visible: c.dot; tone: "live"; pulse: true; anchors.verticalCenter: parent.verticalCenter }
        Txt { text: c.text; color: c.checked ? Theme.strongInk : Theme.text2; font.pixelSize: Theme.tSm + 1; font.weight: Font.Medium; anchors.verticalCenter: parent.verticalCenter }
        Txt { visible: c.count !== ""; text: c.count; color: c.checked ? Theme.strongInk : Theme.text3; opacity: 0.75; font.family: Theme.mono; font.pixelSize: Theme.tXs; anchors.verticalCenter: parent.verticalCenter }
        Badge { count: c.badge; anchors.verticalCenter: parent.verticalCenter }
    }
    MouseArea { anchors.fill: parent; anchors.margins: -4; onClicked: c.clicked(); onPressedChanged: c.scale = pressed ? 0.96 : 1 }
    Behavior on scale { NumberAnimation { duration: Theme.fast; easing.type: Easing.OutBack } }
}
