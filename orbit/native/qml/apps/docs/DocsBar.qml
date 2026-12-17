import QtQuick
import QtQuick.Layouts
import Orbit

// The Documents toolbar: back capsule, file name with a mono meta line, trailing actions.
Rectangle {
    id: bar
    property string title: ""
    property string meta: ""
    default property alias actions: acts.data
    signal back()
    width: parent ? parent.width : 0
    height: 64
    color: Theme.bg
    RowLayout {
        anchors.fill: parent
        anchors.leftMargin: bar.width >= 640 ? Theme.s5 : Theme.s3
        anchors.rightMargin: bar.width >= 640 ? Theme.s5 : Theme.s3
        spacing: Theme.s2
        Btn { kind: "ghost"; icon: "back"; iconSize: 22; onClicked: bar.back() }
        Column {
            Layout.fillWidth: true
            spacing: 2
            Txt { width: parent.width; text: bar.title; lines: 1; font.pixelSize: Theme.tMd; font.weight: Font.Medium; font.letterSpacing: -0.3 }
            MonoLabel { width: parent.width; visible: bar.meta !== ""; text: bar.meta }
        }
        Row { id: acts; spacing: Theme.s1; Layout.alignment: Qt.AlignVCenter }
    }
    Rectangle { anchors.bottom: parent.bottom; width: parent.width; height: 1; color: Theme.line }
}
