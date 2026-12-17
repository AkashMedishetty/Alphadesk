import QtQuick
import Orbit

// App switcher: recent apps as flat cards (last screenshot) on the warm ground; tap to open, swipe a
// card up to close. A card can open beside the app you were using.
Item {
    id: sw
    readonly property real cardW: Math.min(320, Math.max(220, width * (Sys.portrait ? 0.62 : 0.32)))
    Rectangle { anchors.fill: parent; color: Theme.bg2 }
    MouseArea { anchors.fill: parent; onClicked: Sys.switcher = false }
    MonoLabel { visible: Sys.recents.length > 0; x: 32; y: 22; text: "Recent · " + Sys.recents.length }
    Txt { visible: !Sys.recents.length; anchors.centerIn: parent; text: "No recent apps."; color: Theme.text2; font.pixelSize: Theme.tMd }
    ListView {
        id: list
        anchors.fill: parent
        anchors.topMargin: Sys.portrait ? 120 : 62
        anchors.bottomMargin: 70
        orientation: ListView.Horizontal
        spacing: 24
        leftMargin: (width - sw.cardW) / 2
        rightMargin: leftMargin
        model: Sys.recents
        delegate: Item {
            id: card
            required property string modelData
            readonly property var app: Sys.appById(modelData)
            width: sw.cardW
            height: list.height
            Column {
                id: cc
                width: parent.width
                spacing: 12
                Row {
                    spacing: 10
                    AppIcon { app: card.app; size: 28; showLabel: false; width: 28; height: 28 }
                    Txt { text: card.app ? card.app.name : ""; font.weight: Font.Medium; anchors.verticalCenter: parent.verticalCenter }
                    Dot { visible: card.modelData === Sys.app; tone: "accent"; size: 6; anchors.verticalCenter: parent.verticalCenter }
                }
                Rectangle {
                    width: parent.width
                    height: width * 0.625
                    radius: Theme.rLg
                    color: Theme.bg
                    clip: true
                    border.width: 1
                    border.color: Theme.line2
                    Image { anchors.fill: parent; anchors.margins: 1; source: Sys.thumbs[card.modelData] || ""; fillMode: Image.PreserveAspectCrop; smooth: true }
                    AppIcon { visible: !Sys.thumbs[card.modelData]; anchors.centerIn: parent; app: card.app; showLabel: false }
                }
            }
            Chip {
                visible: !!Sys.app && card.modelData !== Sys.app && !!card.app && card.app.kind === "qml"
                anchors.horizontalCenter: cc.horizontalCenter
                y: cc.y + cc.height + 16
                text: "Open beside " + ((Sys.appById(Sys.app) || { name: "" }).name)
                dot: false
                implicitHeight: 38
                onClicked: Sys.openSplit(card.modelData)
            }
            NumberAnimation { id: settle; target: cc; property: "y"; to: 0; duration: Theme.slow; easing.type: Easing.OutBack }
            MouseArea {
                anchors.fill: cc
                drag.target: cc
                drag.axis: Drag.YAxis
                drag.maximumY: 0
                onReleased: { if (cc.y < -120) Sys.close(card.modelData); settle.restart(); }
                onClicked: Sys.open(card.modelData)
            }
        }
    }
    Btn {
        visible: Sys.recents.length > 0
        anchors.horizontalCenter: parent.horizontalCenter
        anchors.bottom: parent.bottom
        anchors.bottomMargin: 20
        text: "Close all"
        onClicked: { Sys.running = []; Sys.thumbs = ({}); Sys.switcher = false; Sys.home(); }
    }
}
