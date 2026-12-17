import QtQuick
import QtQuick.Layouts
import Orbit

// .screen-head with a back button, title, optional subtitle and trailing actions.
RowLayout {
    id: h
    property string title: ""
    property string sub: ""
    property string fallback: "/"
    property var backAction: null
    default property alias actions: acts.data
    width: parent ? parent.width : 0
    spacing: Theme.s3
    Btn { kind: "ghost"; icon: "back"; iconSize: 22; onClicked: h.backAction ? h.backAction() : Store.back(h.fallback) }
    Column {
        Layout.fillWidth: true
        spacing: 2
        Txt { width: parent.width; text: h.title; lines: 2; font.pixelSize: 30; font.weight: Font.DemiBold; font.letterSpacing: -0.5 }
        Txt { visible: h.sub !== ""; width: parent.width; text: h.sub; lines: 1; color: Theme.text3; font.pixelSize: Theme.tSm }
    }
    Row { id: acts; spacing: Theme.s2 }
}
