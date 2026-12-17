import QtQuick
import Orbit

// Capsule button for the media apps (Btn with the media icon set). Kinds: "" (hairline),
// primary (violet), accent (blue), ghost, ink (on the ink-black player chrome), inkSolid.
Rectangle {
    id: b
    property string text: ""
    property string icon: ""
    property int iconSize: small ? 16 : big ? 26 : 19
    property string kind: ""
    property bool small: false
    property bool big: false
    property bool active: false          // a toggled state (shuffle on, repeat on): the spark dot
    signal clicked()
    readonly property bool onInk: kind === "ink" || kind === "inkSolid"
    readonly property color fg: kind === "primary" ? Theme.strongInk : kind === "accent" ? "#FFFFFF"
        : onInk ? Theme.warm : kind === "ghost" ? (active ? Theme.accent : Theme.text2) : (active ? Theme.accent : Theme.text)
    implicitHeight: small ? 36 : big ? 64 : 48
    implicitWidth: text === "" ? implicitHeight : row.implicitWidth + (small ? 26 : 36)
    radius: height / 2
    color: kind === "primary" ? Theme.strong : kind === "accent" ? Theme.accent : kind === "inkSolid" ? Theme.warm
        : kind === "ink" ? Theme.ink : kind === "ghost" ? "transparent" : (active ? Theme.accentSoft : Theme.surface)
    border.width: kind === "" || kind === "ink" ? 1 : 0
    border.color: kind === "ink" ? Qt.rgba(244 / 255, 241 / 255, 235 / 255, 0.18) : Theme.line2
    opacity: enabled ? 1 : 0.4
    Behavior on scale { NumberAnimation { duration: Theme.fast; easing.type: Easing.OutBack } }
    Row {
        id: row
        anchors.centerIn: parent
        spacing: 7
        MediaIcon {
            visible: b.icon !== ""
            name: b.icon
            size: b.iconSize
            color: b.kind === "inkSolid" ? Theme.ink : b.fg
            anchors.verticalCenter: parent.verticalCenter
        }
        Txt { visible: b.text !== ""; text: b.text; color: b.kind === "inkSolid" ? Theme.ink : b.fg; font.pixelSize: b.small ? Theme.tXs + 1 : Theme.tSm + 1; font.weight: Font.Medium; anchors.verticalCenter: parent.verticalCenter }
    }
    // toggled: the brand dot under the icon
    Rectangle {
        visible: b.active && b.text === ""
        width: 5; height: 5; radius: 2.5
        color: Theme.accent
        anchors.horizontalCenter: parent.horizontalCenter
        anchors.bottom: parent.bottom
        anchors.bottomMargin: b.small ? 3 : 5
    }
    MouseArea {
        anchors.fill: parent
        anchors.margins: b.height < 44 ? -(44 - b.height) / 2 : 0
        enabled: b.enabled
        onPressedChanged: { b.scale = pressed ? 0.94 : 1; }
        onCanceled: b.scale = 1
        onClicked: b.clicked()
    }
}
