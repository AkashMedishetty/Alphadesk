import QtQuick
import Orbit

// One keyboard key: press highlight, a preview bubble for characters, repeat for backspace.
Rectangle {
    id: k
    property string label
    property real unit: 80
    property real wide: 1
    property bool upper: false
    property bool caps: false
    property string enterLabel: "Go"
    signal tapped()
    readonly property bool special: ["⇧", "⌫", "⏎", "space", "123", "ABC", "#+=", "⌄"].indexOf(label) >= 0
    readonly property string shown: label === "space" ? "" : label === "⏎" ? enterLabel : (upper && label.length === 1 && !special ? label.toUpperCase() : label)
    width: unit * wide + 6 * (wide - 1)
    height: 50
    radius: 9
    color: ma.pressed ? (Theme.dark ? "#3a4252" : "#b9bfcb") : label === "⏎" ? Theme.accent : (label === "⇧" && (upper || caps)) ? (Theme.dark ? "#eef1f5" : "#ffffff") : special ? (Theme.dark ? "#2a303b" : "#aeb5c2") : (Theme.dark ? "#323947" : "#ffffff")
    Rectangle { anchors.fill: parent; anchors.topMargin: 1.5; radius: parent.radius; color: "#000000"; opacity: 0.25; z: -1; y: 1.5 }
    Txt {
        anchors.centerIn: parent
        text: k.label === "⇧" ? (k.caps ? "⇪" : "⇧") : k.shown
        color: k.label === "⏎" ? Theme.accentInk : (k.label === "⇧" && (k.upper || k.caps)) ? "#0a0c0f" : Theme.text
        font.pixelSize: k.special ? (k.label.length > 1 && k.label !== "⏎" ? 15 : 20) : 22
        font.weight: k.special ? Font.DemiBold : Font.Normal
    }
    Txt { visible: k.label === "space"; anchors.centerIn: parent; text: "space"; color: Theme.text3; font.pixelSize: 14 }
    Rectangle {
        visible: ma.pressed && !k.special
        width: Math.max(k.width + 16, 56)
        height: 66
        radius: 12
        anchors.horizontalCenter: parent.horizontalCenter
        anchors.bottom: parent.top
        anchors.bottomMargin: 4
        color: Theme.dark ? "#454e60" : "#ffffff"
        z: 5
        Txt { anchors.centerIn: parent; text: k.shown; font.pixelSize: 32; color: Theme.text }
    }
    Timer { id: rep; interval: 420; repeat: true; onTriggered: { interval = 70; k.tapped(); } }
    MouseArea {
        id: ma
        anchors.fill: parent
        anchors.margins: -3
        onPressed: if (k.label === "⌫") { k.tapped(); rep.interval = 420; rep.start(); }
        onReleased: { if (k.label !== "⌫" && containsMouse) k.tapped(); rep.stop(); }
        onCanceled: rep.stop()
    }
}
