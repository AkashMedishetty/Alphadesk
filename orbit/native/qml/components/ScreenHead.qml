import QtQuick
import QtQuick.Layouts
import Orbit

// Screen title: DM Sans, tight, in ink.
RowLayout {
    id: h
    property string title: ""
    default property alias actions: acts.data
    width: parent ? parent.width : 0
    spacing: Theme.s3
    Txt { Layout.fillWidth: true; text: h.title; lines: 1; font.pixelSize: 34; font.weight: Font.Medium; font.letterSpacing: -1.1 }
    Row { id: acts; spacing: Theme.s2 }
}
