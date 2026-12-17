import QtQuick
import QtQuick.Layouts
import Orbit

// Screen title with a back button, optional subtitle and trailing actions.
RowLayout {
    id: h
    property string title: ""
    property string sub: ""
    property string fallback: "/"
    property var backAction: null
    default property alias actions: acts.data
    width: parent ? parent.width : 0
    spacing: Theme.s2
    Btn { Layout.alignment: Qt.AlignTop; kind: "ghost"; icon: "back"; iconSize: 22; onClicked: h.backAction ? h.backAction() : Store.back(h.fallback) }
    Column {
        Layout.fillWidth: true
        spacing: 3
        topPadding: 3
        Txt { width: parent.width; text: h.title; lines: 2; font.pixelSize: h.width < 520 ? 24 : 30; font.weight: Font.Medium; font.letterSpacing: h.width < 520 ? -0.6 : -0.9 }
        Txt { visible: h.sub !== ""; width: parent.width; text: h.sub; lines: 1; color: Theme.text2; font.pixelSize: Theme.tSm + 1 }
    }
    Row { id: acts; Layout.alignment: Qt.AlignTop; spacing: Theme.s2 }
}
