import QtQuick
import Orbit

// Section label in the production voice (DM Mono caps), optional link and extra on the right.
Item {
    id: h
    property string title: ""
    property string link: ""
    property string extra: ""
    property color titleColor: Theme.text3
    default property alias trailing: right.data
    signal linkClicked()
    width: parent ? parent.width : 0
    implicitHeight: 26
    MonoLabel { text: h.title; color: h.titleColor; anchors.left: parent.left; anchors.verticalCenter: parent.verticalCenter }
    Row {
        id: right
        anchors.right: parent.right
        anchors.verticalCenter: parent.verticalCenter
        spacing: Theme.s2
        MonoLabel { visible: h.extra !== ""; text: h.extra; anchors.verticalCenter: parent.verticalCenter }
        Txt {
            visible: h.link !== ""
            text: h.link + " →"
            color: Theme.accent
            font.pixelSize: Theme.tSm
            font.weight: Font.Medium
            anchors.verticalCenter: parent.verticalCenter
            MouseArea { anchors.fill: parent; anchors.margins: -12; onClicked: h.linkClicked() }
        }
    }
}
