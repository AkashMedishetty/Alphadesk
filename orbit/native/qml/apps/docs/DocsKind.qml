import QtQuick
import Orbit
import "../../js/docs.js" as D

// A document's kind as a small paper tile: the extension in DM Mono with the blue dot.
Rectangle {
    id: k
    property string name: ""
    property string kind: ""
    property int size: 44
    width: size
    height: size * 1.2
    radius: size * 0.18
    color: k.kind === "pdf" || k.kind === "slides" ? Theme.strong : Theme.surface2
    border.width: k.kind === "pdf" || k.kind === "slides" ? 0 : 1
    border.color: Theme.line2
    readonly property color ink: k.kind === "pdf" || k.kind === "slides" ? Theme.strongInk : Theme.text2
    Text {
        anchors.centerIn: parent
        anchors.verticalCenterOffset: -k.size * 0.08
        text: (D.ext(k.name) || "FILE").slice(0, 4)
        color: k.ink
        font.family: Theme.mono
        font.pixelSize: Math.max(9, k.size * 0.22)
        font.letterSpacing: 0.6
    }
    Rectangle {
        width: Math.max(5, k.size * 0.12); height: width; radius: width / 2
        color: Theme.accent
        anchors.horizontalCenter: parent.horizontalCenter
        anchors.bottom: parent.bottom
        anchors.bottomMargin: k.size * 0.16
    }
}
