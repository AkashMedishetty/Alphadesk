import QtQuick
import Orbit

// Launcher icon: a flat squircle-ish tile (warm surface, hairline) with a violet monoline glyph.
// The Orbit app wears the PhE app icon. Waiting items show as a blue count capsule.
Item {
    id: ai
    property var app
    property int size: 60
    property int badge: 0
    property bool showLabel: true
    signal clicked()
    signal pressAndHold()
    width: size + 30
    height: size + (showLabel ? 28 : 0)
    readonly property bool brandIcon: !!ai.app && ai.app.id === "work"
    Rectangle {
        id: tile
        width: ai.size
        height: ai.size
        radius: ai.size * 0.3
        anchors.horizontalCenter: parent.horizontalCenter
        color: ai.brandIcon ? Theme.violet : Theme.surface
        border.width: ai.brandIcon ? 0 : 1
        border.color: Theme.line
        Behavior on scale { NumberAnimation { duration: Theme.med; easing.type: Easing.OutBack; easing.overshoot: 2 } }
        Image {
            visible: ai.brandIcon
            anchors.fill: parent
            source: "qrc:/Orbit/brand/svg/phe-app-icon-rounded.svg"
            sourceSize.width: ai.size * 2
            sourceSize.height: ai.size * 2
            smooth: true
        }
        Icon {
            visible: !ai.brandIcon
            anchors.centerIn: parent
            name: ai.app ? ai.app.icon || "spark" : "spark"
            size: ai.size * 0.44
            stroke: 2
            color: ai.app && ai.app.color && ai.app.tint ? ai.app.color : Theme.strong
        }
        Badge { count: ai.badge; x: parent.width - 13; y: -5 }
    }
    Txt {
        visible: ai.showLabel
        anchors.top: tile.bottom
        anchors.topMargin: 8
        anchors.horizontalCenter: parent.horizontalCenter
        width: parent.width
        horizontalAlignment: Text.AlignHCenter
        text: ai.app ? ai.app.name : ""
        lines: 1
        font.pixelSize: Theme.tXs + 1
        color: Theme.text
    }
    MouseArea {
        anchors.fill: parent
        onPressedChanged: tile.scale = pressed ? 0.9 : 1
        onClicked: ai.clicked()
        onPressAndHold: ai.pressAndHold()
    }
}
