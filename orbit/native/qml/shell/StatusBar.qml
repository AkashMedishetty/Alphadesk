import QtQuick
import Orbit
import "../js/time.js" as T

// Top status bar: time · scene · (centre) notifications · Wi-Fi, battery. Drag down → shade.
Item {
    id: sb
    height: 28
    property bool onWallpaper: false
    readonly property color fg: onWallpaper || Sys.locked ? "#eef1f5" : Theme.text
    Rectangle { anchors.fill: parent; color: sb.onWallpaper || Sys.locked ? "transparent" : Theme.bg2 }
    Row {
        x: 16
        anchors.verticalCenter: parent.verticalCenter
        spacing: 10
        Txt { text: T.fmtTime(Store.now); color: sb.fg; font.pixelSize: 13; font.weight: Font.DemiBold }
        Rectangle {
            visible: Sys.scene !== "work"
            height: 18; radius: 9
            width: scTxt.implicitWidth + 16
            color: Qt.rgba(1, 1, 1, Theme.dark || sb.onWallpaper ? 0.1 : 0)
            border.width: Theme.dark || sb.onWallpaper ? 0 : 1
            border.color: Theme.line2
            anchors.verticalCenter: parent.verticalCenter
            Txt { id: scTxt; anchors.centerIn: parent; text: Sys.sceneInfo.name; color: sb.fg; font.pixelSize: 11; font.weight: Font.DemiBold }
        }
        Icon { visible: Sys.dnd; name: "moon"; size: 14; color: sb.fg; anchors.verticalCenter: parent.verticalCenter }
    }
    Row {
        anchors.centerIn: parent
        spacing: 6
        visible: Store.pendingApprovals.length + Store.unreadInbox > 0 && !Sys.locked
        Dot { tone: "urgent"; anchors.verticalCenter: parent.verticalCenter }
        Txt { text: (Store.pendingApprovals.length ? Store.pendingApprovals.length + " to approve" : "") + (Store.pendingApprovals.length && Store.unreadInbox ? " · " : "") + (Store.unreadInbox ? Store.unreadInbox + " unread" : ""); color: sb.fg; font.pixelSize: 12; opacity: 0.85 }
    }
    Row {
        anchors.right: parent.right
        anchors.rightMargin: 16
        anchors.verticalCenter: parent.verticalCenter
        spacing: 10
        Txt { visible: Store.conn !== "live" && !!Store.token; text: Store.conn === "offline" ? "Hub offline" : "Connecting…"; color: Theme.warn; font.pixelSize: 12 }
        Rectangle {
            visible: false // assistant entry: returns with the Purple Hat redesign
            width: 26; height: 20; radius: 10
            color: Qt.rgba(127 / 255, 216 / 255, 1, 0.16)
            anchors.verticalCenter: parent.verticalCenter
            Rectangle { anchors.centerIn: parent; width: 8; height: 8; radius: 4; color: "#7fd8ff" }
            MouseArea { anchors.fill: parent; anchors.margins: -8; onClicked: Sys.assistant = true; z: 2 }
        }
        WifiGlyph { visible: Sys.wifiOn; strength: Sys.signal; color: sb.fg; anchors.verticalCenter: parent.verticalCenter }
        BatteryGlyph { visible: Sys.battery >= 0; percent: Sys.battery; charging: Sys.charging; color: sb.fg; anchors.verticalCenter: parent.verticalCenter }
    }
    MouseArea {
        anchors.fill: parent
        property real y0: 0
        onPressed: function (e) { y0 = e.y; }
        onReleased: function (e) { if (e.y - y0 > 12 || Math.abs(e.y - y0) < 4) Sys.shade = true; }
    }
}
