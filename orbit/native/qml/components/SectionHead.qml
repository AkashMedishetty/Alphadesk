import QtQuick
import Orbit

// .section-head: small uppercase title, optional right-hand link and extra text.
Item {
    id: h
    property string title: ""
    property string link: ""
    property string extra: ""
    property color titleColor: Theme.text3
    default property alias trailing: right.data
    signal linkClicked()
    width: parent ? parent.width : 0
    implicitHeight: 28
    Txt {
        text: h.title.toUpperCase()
        color: h.titleColor
        font.pixelSize: Theme.tXs
        font.weight: Font.DemiBold
        font.letterSpacing: 1
        anchors.left: parent.left
        anchors.top: parent.top
        anchors.topMargin: 2
    }
    Row {
        id: right
        anchors.right: parent.right
        anchors.top: parent.top
        spacing: Theme.s2
        Txt { visible: h.extra !== ""; text: h.extra; color: Theme.text3; font.pixelSize: Theme.tXs }
        Txt {
            visible: h.link !== ""
            text: h.link
            color: Theme.text2
            font.pixelSize: Theme.tXs
            font.weight: Font.DemiBold
            MouseArea { anchors.fill: parent; anchors.margins: -12; onClicked: h.linkClicked() }
        }
    }
}
