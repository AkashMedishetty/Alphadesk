import QtQuick
import Orbit

// One navigation stop. Quiet by default (text3 monoline icon); the active stop turns violet and
// gets the blue spark dot — beside it on the rail, above it in the bottom bar. No pill background.
Item {
    id: it
    property string label
    property string icon
    property bool active: false
    property int badge: 0
    property bool accentBadge: true
    property bool showLabel: true
    property bool horizontal: false     // bottom bar: the dot sits above the icon
    signal clicked()
    implicitWidth: horizontal ? 72 : 64
    implicitHeight: showLabel ? (horizontal ? 56 : 54) : 44
    readonly property color ink: active ? Theme.strong : Theme.text3

    Column {
        id: col
        anchors.centerIn: parent
        spacing: 4
        Item {
            width: 22; height: 22
            anchors.horizontalCenter: parent.horizontalCenter
            Icon { name: it.icon; size: 22; stroke: it.active ? 2.2 : 1.9; color: it.ink }
            Badge { count: it.badge; accent: it.accentBadge; x: 13; y: -7 }
        }
        Txt {
            visible: it.showLabel
            text: it.label
            anchors.horizontalCenter: parent.horizontalCenter
            color: it.active ? Theme.strong : Theme.text3
            font.pixelSize: Theme.t2xs
            font.weight: Font.Medium
        }
    }
    // the spark: a blue dot marks where you are
    Rectangle {
        width: it.active ? 6 : 0
        height: width
        radius: width / 2
        color: Theme.accent
        x: it.horizontal ? (it.width - width) / 2 : 8 - width / 2
        y: it.horizontal ? col.y - 8 - height / 2 : col.y + 11 - height / 2
        Behavior on width { NumberAnimation { duration: Theme.med; easing.type: Easing.OutBack; easing.overshoot: 2 } }
    }
    Press { target: col; pressedScale: 0.92; onClicked: it.clicked() }
}
