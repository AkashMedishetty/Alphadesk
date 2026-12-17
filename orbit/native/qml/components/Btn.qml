import QtQuick
import Orbit

// .btn / .btn.primary / .danger / .ghost / .sm / .icon-only / .block
Rectangle {
    id: b
    property string text: ""
    property string icon: ""
    property int iconSize: small ? 15 : 18
    property real iconStroke: 1.75
    property string kind: "" // "" | primary | danger | ghost
    property bool small: false
    property bool iconOnly: text === "" && icon !== ""
    signal clicked()

    readonly property color fg: kind === "primary" ? Theme.accentInk : kind === "danger" ? Theme.urgent : kind === "ghost" ? Theme.text2 : Theme.text
    implicitHeight: small ? 36 : 44
    implicitWidth: iconOnly ? implicitHeight : row.implicitWidth + (small ? 24 : 32)
    radius: Theme.rSm
    color: kind === "primary" ? Theme.accent : kind === "danger" ? Theme.urgentSoft : kind === "ghost" ? "transparent" : Theme.surface2
    border.width: kind === "" ? 1 : 0
    border.color: Theme.line
    opacity: enabled ? 1 : 0.45

    Row {
        id: row
        anchors.centerIn: parent
        spacing: Theme.s2
        Icon { visible: b.icon !== ""; name: b.icon; size: b.iconSize; stroke: b.iconStroke; color: b.fg; anchors.verticalCenter: parent.verticalCenter }
        Txt { visible: b.text !== ""; text: b.text; color: b.fg; font.pixelSize: b.small ? Theme.tXs : Theme.tSm; font.weight: Font.DemiBold; anchors.verticalCenter: parent.verticalCenter }
    }
    Press { onClicked: b.clicked() }
}
