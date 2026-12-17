import QtQuick
import Orbit
import "../js/time.js" as T

// Status line: time and scene (mono) on the left, a blue dot when something waits, Wi-Fi and
// battery on the right. Tap or pull down → control centre.
Item {
    id: sb
    height: 30
    property bool onWallpaper: false
    readonly property color fg: Theme.text
    readonly property bool waiting: Store.pendingApprovals.length + Store.unreadInbox > 0
    Rectangle { anchors.fill: parent; color: Theme.bg; visible: !sb.onWallpaper && !Sys.locked }
    Row {
        x: 22
        anchors.verticalCenter: parent.verticalCenter
        spacing: 12
        Txt { text: T.fmtTime(Store.now); color: sb.fg; font.pixelSize: 13; font.weight: Font.Medium; anchors.verticalCenter: parent.verticalCenter }
        MonoLabel { visible: Sys.scene !== "work"; text: Sys.sceneInfo.name; color: Theme.text2; anchors.verticalCenter: parent.verticalCenter }
        Dot { visible: sb.waiting && !Sys.locked; tone: "accent"; size: 7; anchors.verticalCenter: parent.verticalCenter }
    }
    Row {
        anchors.right: parent.right
        anchors.rightMargin: 22
        anchors.verticalCenter: parent.verticalCenter
        spacing: 14
        MonoLabel { visible: Store.conn !== "live" && !!Store.token; text: Store.conn === "offline" ? "Hub offline" : "Connecting"; color: Theme.warn; anchors.verticalCenter: parent.verticalCenter }
        Icon { visible: Sys.dnd; name: "moon"; size: 14; color: sb.fg; anchors.verticalCenter: parent.verticalCenter }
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
