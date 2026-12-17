import QtQuick
import QtQuick.Layouts
import Orbit

// The mini player: a capsule holding the album art (a circle), the track, and prev / play / next.
// Main places it above the dock while music plays; tapping the track opens Music.
Rectangle {
    id: mp
    visible: Media.active
    implicitHeight: 64
    implicitWidth: 440
    radius: height / 2
    property bool opensApp: true          // false inside Music: tapping shows its now-playing view
    signal tapped()
    color: Theme.surface
    border.width: 1
    border.color: Theme.line
    RowLayout {
        anchors.fill: parent
        anchors.leftMargin: 8
        anchors.rightMargin: 8
        spacing: 10
        MediaArt {
            Layout.preferredWidth: 48
            Layout.preferredHeight: 48
            radius: 24
            maskColor: mp.color
            decode: 120
            source: Media.nowInfo.art
        }
        Item {
            Layout.fillWidth: true
            Layout.fillHeight: true
            Column {
                anchors.verticalCenter: parent.verticalCenter
                width: parent.width
                spacing: 3
                Txt { width: parent.width; text: Media.nowInfo.title; lines: 1; font.pixelSize: Theme.tSm + 1; font.weight: Font.Medium }
                Txt { width: parent.width; text: Media.nowInfo.artist; lines: 1; color: Theme.text2; font.pixelSize: Theme.tXs + 1 }
                Item {
                    width: parent.width; height: 6
                    Rectangle { y: 2; width: parent.width; height: 2; radius: 1; color: Theme.surface3 }
                    Rectangle { y: 2; width: parent.width * Media.progress; height: 2; radius: 1; color: Theme.strong }
                }
            }
            MouseArea { anchors.fill: parent; onClicked: { mp.tapped(); if (mp.opensApp) Sys.open("music"); } }
        }
        MediaBtn { kind: "ghost"; icon: "prev"; small: true; onClicked: Media.prev() }
        MediaBtn { kind: "primary"; icon: Media.playing ? "pause" : "play"; onClicked: Media.toggle() }
        MediaBtn { kind: "ghost"; icon: "next"; small: true; onClicked: Media.next(false) }
        MediaBtn { kind: "ghost"; icon: "x"; small: true; iconSize: 15; onClicked: Media.stop() }
    }
}
