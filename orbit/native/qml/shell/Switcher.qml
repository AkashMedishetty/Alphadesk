import QtQuick
import Orbit

// App switcher: recent apps as cards (last screenshot), tap to open, swipe a card up to close.
Item {
    id: sw
    Rectangle { anchors.fill: parent; color: "#05060a"; opacity: 0.88 }
    MouseArea { anchors.fill: parent; onClicked: Sys.switcher = false }
    Txt { visible: !Sys.recents.length; anchors.centerIn: parent; text: "No recent apps"; color: "#9aa3b2"; font.pixelSize: Theme.tMd }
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
                    Txt { text: card.app ? card.app.name : ""; color: "#ffffff"; font.weight: Font.DemiBold; anchors.verticalCenter: parent.verticalCenter }
                }
                Rectangle {
                    width: parent.width
                    height: width * 0.6
                    radius: 16
                    color: Theme.bg
                    clip: true
                    border.width: 1
                    border.color: Qt.rgba(1, 1, 1, 0.15)
                    Image { anchors.fill: parent; anchors.margins: 1; source: Sys.thumbs[card.modelData] || ""; fillMode: Image.PreserveAspectCrop; smooth: true }
                    AppIcon { visible: !Sys.thumbs[card.modelData]; anchors.centerIn: parent; app: card.app; showLabel: false }
                }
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
