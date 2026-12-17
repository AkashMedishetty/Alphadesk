import QtQuick
import Orbit

// Capsule buttons (the brand's pill): primary = violet, accent = electric blue, plain = hairline, ghost.
Rectangle {
    id: b
    property string text: ""
    property string icon: ""
    property int iconSize: small ? 15 : 17
    property real iconStroke: 2
    property string kind: "" // "" | primary | accent | danger | ghost
    property bool small: false
    property bool iconOnly: text === "" && icon !== ""
    signal clicked()

    readonly property color fg: kind === "primary" ? Theme.strongInk : kind === "accent" ? "#FFFFFF" : kind === "danger" ? Theme.urgent : kind === "ghost" ? Theme.text2 : Theme.text
    implicitHeight: small ? 34 : 44
    implicitWidth: iconOnly ? implicitHeight : row.implicitWidth + (small ? 26 : 36)
    radius: height / 2
    color: kind === "primary" ? Theme.strong : kind === "accent" ? Theme.accent : kind === "danger" ? Theme.urgentSoft : kind === "ghost" ? "transparent" : Theme.surface
    border.width: kind === "" ? 1 : 0
    border.color: Theme.line2
    opacity: enabled ? 1 : 0.4
    Behavior on scale { NumberAnimation { duration: Theme.fast; easing.type: Easing.OutBack } }

    Row {
        id: row
        anchors.centerIn: parent
        spacing: 7
        Icon { visible: b.icon !== ""; name: b.icon; size: b.iconSize; stroke: b.iconStroke; color: b.fg; anchors.verticalCenter: parent.verticalCenter }
        Txt { visible: b.text !== ""; text: b.text; color: b.fg; font.pixelSize: b.small ? Theme.tXs + 1 : Theme.tSm + 1; font.weight: Font.Medium; anchors.verticalCenter: parent.verticalCenter }
    }
    Press { onClicked: b.clicked() }
}
