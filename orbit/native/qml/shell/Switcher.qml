import QtQuick
import Orbit

// App switcher: recent apps as cards (last screenshot), tap to open, swipe a card up to close.
Item {
    id: sw
    Rectangle { anchors.fill: parent; color: Theme.bg2; opacity: 0.97 }
    MouseArea { anchors.fill: parent; onClicked: Sys.switcher = false }
    Txt { visible: !Sys.recents.length; anchors.centerIn: parent; text: "No recent apps."; color: Theme.text3; font.pixelSize: Theme.tMd }
    ListView {
        id: list
        anchors.fill: parent
        anchors.topMargin: 50
        anchors.bottomMargin: 70
        orientation: ListView.Horizontal
        spacing: 26
        leftMargin: (width - 300) / 2
        rightMargin: leftMargin
        model: Sys.recents
        delegate: Item {
            id: card
            required property string modelData
            readonly property var app: Sys.appById(modelData)
            width: 300
            height: list.height
            Column {
                id: cc
                width: parent.width
                spacing: 12
                Row {
                    spacing: 8
                    AppIcon { app: card.app; size: 26; showLabel: false; width: 26; height: 26 }
                    Txt { text: card.app ? card.app.name : ""; font.weight: Font.Medium; anchors.verticalCenter: parent.verticalCenter }
                }
                Rectangle {
                    width: parent.width
                    height: width * 0.6
                    radius: 16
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
                implicitHeight: 36
                onClicked: Sys.openSplit(card.modelData)
            }
            MouseArea {
                anchors.fill: cc
                drag.target: cc
                drag.axis: Drag.YAxis
                drag.maximumY: 0
                onReleased: { if (cc.y < -120) Sys.close(card.modelData); cc.y = 0; }
                onClicked: Sys.open(card.modelData)
            }
        }
    }
    Btn {
        visible: Sys.recents.length > 0
        anchors.horizontalCenter: parent.horizontalCenter
        anchors.bottom: parent.bottom
        anchors.bottomMargin: 20
        kind: "ghost"
        text: "Close all"
        onClicked: { Sys.running = []; Sys.thumbs = ({}); Sys.switcher = false; Sys.home(); }
    }
}
