import QtQuick
import QtQuick.Layouts
import Orbit

// "Now playing" for the lock screen and the control centre: art, track, a line-and-dot progress,
// prev / play / next. Hidden while nothing plays.
Card {
    id: np
    visible: Media.active
    width: parent ? parent.width : 300
    height: visible ? col.implicitHeight + 28 : 0
    Column {
        id: col
        x: 14; y: 14
        width: parent.width - 28
        spacing: 10
        RowLayout {
            width: parent.width
            spacing: 12
            MediaArt { Layout.preferredWidth: 52; Layout.preferredHeight: 52; maskColor: np.color; decode: 120; source: Media.nowInfo.art }
            Column {
                Layout.fillWidth: true
                spacing: 2
                MonoLabel { text: Media.playing ? "Now playing" : "Paused"; color: Media.playing ? Theme.accent : Theme.text3 }
                Txt { width: parent.width; text: Media.nowInfo.title; lines: 1; font.pixelSize: Theme.tSm + 1; font.weight: Font.Medium }
                Txt { width: parent.width; text: Media.nowInfo.artist; lines: 1; color: Theme.text2; font.pixelSize: Theme.tXs + 1 }
            }
            MediaBtn { kind: "ghost"; small: true; icon: "prev"; onClicked: Media.prev() }
            MediaBtn { kind: "primary"; small: true; icon: Media.playing ? "pause" : "play"; onClicked: Media.toggle() }
            MediaBtn { kind: "ghost"; small: true; icon: "next"; onClicked: Media.next(false) }
        }
        Item {
            width: parent.width; height: 4
            Rectangle { width: parent.width; height: 3; radius: 1.5; color: Theme.surface3 }
            Rectangle { width: Math.max(3, parent.width * Media.progress); height: 3; radius: 1.5; color: Theme.strong }
        }
    }
}
