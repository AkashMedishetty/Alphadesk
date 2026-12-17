import QtQuick
import Orbit

// The dock: one capsule holding favourite apps and "Ask Orbit" (a capsule with the blue dot).
Rectangle {
    id: dk
    property var favourites: ["work", "claude", "inbox", "agents", "whatsapp"]
    property var badgeFor: function (id) { return 0; }
    height: 72
    width: row.implicitWidth + 24
    radius: height / 2
    color: Theme.surface
    border.width: 1
    border.color: Theme.line
    Row {
        id: row
        anchors.centerIn: parent
        spacing: 6
        Repeater {
            model: dk.favourites
            AppIcon {
                required property string modelData
                app: Sys.appById(modelData)
                size: 48
                showLabel: false
                width: 54
                badge: dk.badgeFor(modelData)
                onClicked: Sys.open(modelData)
                anchors.verticalCenter: parent.verticalCenter
            }
        }
        Rectangle { width: 1; height: 34; color: Theme.line2; anchors.verticalCenter: parent.verticalCenter }
        Item { width: 6; height: 1 }
        Rectangle {
            id: ask
            width: 230
            height: 48
            radius: 24
            color: Theme.surface2
            anchors.verticalCenter: parent.verticalCenter
            Row {
                x: 18
                anchors.verticalCenter: parent.verticalCenter
                spacing: 12
                Dot { tone: "accent"; size: 10; anchors.verticalCenter: parent.verticalCenter }
                Txt { text: "Ask Orbit"; color: Theme.text2; font.pixelSize: Theme.tBase; anchors.verticalCenter: parent.verticalCenter }
            }
            Behavior on scale { NumberAnimation { duration: Theme.fast; easing.type: Easing.OutBack } }
            MouseArea { anchors.fill: parent; onPressedChanged: ask.scale = pressed ? 0.96 : 1; onClicked: Sys.assistant = true }
        }
    }
}
