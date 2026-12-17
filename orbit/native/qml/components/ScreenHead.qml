import QtQuick
import QtQuick.Layouts
import Orbit

// .screen-head: big title and trailing actions.
RowLayout {
    id: h
    property string title: ""
    default property alias actions: acts.data
    width: parent ? parent.width : 0
    spacing: Theme.s3
    Txt { Layout.fillWidth: true; text: h.title; lines: 1; font.pixelSize: 30; font.weight: Font.DemiBold; font.letterSpacing: -0.6 }
    Row { id: acts; spacing: Theme.s2 }
}
