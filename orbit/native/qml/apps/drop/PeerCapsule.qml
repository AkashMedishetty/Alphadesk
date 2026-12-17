import QtQuick
import Orbit
import "../../js/drop.js" as F

// A nearby device as a capsule: a round device glyph, the name, its model in the mono voice, and
// the brand dot (blue = identity proven by its certificate). Tap to send; drop the "to send"
// bundle on it to send too.
Item {
    id: pc
    property var peer
    property bool busy: false
    property bool armed: false
    property bool hover: false
    signal tapped()
    signal dropped()
    implicitHeight: 64
    implicitWidth: Math.min(320, row.implicitWidth + 28)
    scale: hover ? 1.04 : 1
    Behavior on scale { NumberAnimation { duration: Theme.med; easing.type: Easing.OutBack } }

    Rectangle {
        id: bg
        anchors.fill: parent
        radius: height / 2
        color: pc.hover ? Theme.accentSoft : Theme.surface
        border.width: pc.hover ? 1.5 : 1
        border.color: pc.hover ? Theme.accent : pc.armed ? Theme.strong : Theme.line2
        Behavior on color { ColorAnimation { duration: Theme.fast } }
    }
    Row {
        id: row
        x: 8
        anchors.verticalCenter: parent.verticalCenter
        spacing: 12
        Rectangle {
            width: 48; height: 48; radius: 24
            color: Theme.strongSoft
            anchors.verticalCenter: parent.verticalCenter
            Icon { anchors.centerIn: parent; name: F.peerIcon(pc.peer); size: 22; color: Theme.strong }
        }
        Column {
            anchors.verticalCenter: parent.verticalCenter
            spacing: 3
            Txt { text: pc.peer ? pc.peer.alias : ""; lines: 1; width: Math.min(implicitWidth, 190); font.weight: Font.Medium }
            MonoLabel { text: F.peerModel(pc.peer) + (pc.peer && pc.peer.known ? " · known" : ""); width: Math.min(implicitWidth, 190) }
        }
        Item {
            width: pc.busy ? dl.implicitWidth + 4 : 14
            height: 48
            anchors.verticalCenter: parent.verticalCenter
            Dot { visible: !pc.busy; anchors.centerIn: parent; size: 10; tone: pc.peer && pc.peer.verified ? "accent" : "" }
            DotLoader { id: dl; visible: pc.busy; size: 6; anchors.centerIn: parent }
        }
    }
    Press { onClicked: pc.tapped() }
    DropArea {
        anchors.fill: parent
        keys: ["orbit-drop"]
        onEntered: pc.hover = true
        onExited: pc.hover = false
        onDropped: { pc.hover = false; pc.dropped(); }
    }
}
