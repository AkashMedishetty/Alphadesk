import QtQuick
import Orbit

// A launcher icon: coloured rounded square + glyph + label, with an optional badge.
Item {
    id: ai
    property var app
    property int size: 62
    property int badge: 0
    property bool showLabel: true
    signal clicked()
    signal pressAndHold()
    width: size + 28
    height: size + (showLabel ? 26 : 0)
    Rectangle {
        id: tile
        width: ai.size
        height: ai.size
        radius: ai.size * 0.28
        anchors.horizontalCenter: parent.horizontalCenter
        color: ai.app ? ai.app.color || "#596273" : "#596273"
        gradient: Gradient {
            GradientStop { position: 0; color: Qt.lighter(tile.color, 1.18) }
            GradientStop { position: 1; color: tile.color }
        }
        Icon {
            anchors.centerIn: parent
            name: ai.app ? ai.app.icon || "spark" : "spark"
            size: ai.size * 0.46
            stroke: 1.9
            color: "#ffffff"
        }
        Badge { count: ai.badge; x: parent.width - 14; y: -5 }
    }
    Txt {
        visible: ai.showLabel
        anchors.top: tile.bottom
        anchors.topMargin: 7
        anchors.horizontalCenter: parent.horizontalCenter
        width: parent.width
        horizontalAlignment: Text.AlignHCenter
        text: ai.app ? ai.app.name : ""
        lines: 1
        font.pixelSize: Theme.tXs
        font.weight: Font.Medium
        color: Theme.text
    }
    MouseArea {
        anchors.fill: parent
        onPressedChanged: tile.scale = pressed ? 0.92 : 1
        onClicked: ai.clicked()
        onPressAndHold: ai.pressAndHold()
    }
}
