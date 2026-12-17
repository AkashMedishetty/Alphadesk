import QtQuick
import Orbit

// The left navigation rail (client/src/components/Nav.svelte, ≥600 px layout).
Rectangle {
    id: rail
    width: 76
    color: Theme.bg2
    readonly property var items: [
        { path: "/", section: "", label: "Now", icon: "now", badge: "" },
        { path: "/approvals", section: "approvals", label: "Approvals", icon: "approvals", badge: "approvals" },
        { path: "/inbox", section: "inbox", label: "Inbox", icon: "inbox", badge: "inbox" },
        { path: "/events", section: "events", label: "Events", icon: "events", badge: "" },
        { path: "/sessions", section: "sessions", label: "Agents", icon: "sessions", badge: "sessions" },
        { path: "/reminders", section: "reminders", label: "Reminders", icon: "reminders", badge: "reminders" },
        { path: "/devices", section: "devices", label: "Devices", icon: "devices", badge: "" }
    ].concat(Native.orbitOS ? [{ path: "/tablet", section: "tablet", label: "This tablet", icon: "screen", badge: "" }] : [])
    readonly property string current: Store.basePath.split("/").filter(Boolean)[0] || ""
    readonly property bool tight: height < 640
    clip: true

    function count(b) {
        switch (b) {
        case "approvals": return Store.pendingApprovals.length;
        case "inbox": return Store.unreadInbox;
        case "sessions": return Store.waitingSessions;
        case "reminders": return Store.dueReminders;
        }
        return 0;
    }

    Rectangle { anchors.right: parent.right; width: 1; height: parent.height; color: Theme.line }

    Item {
        id: brand
        width: 76
        height: rail.tight ? 52 : 70
        Canvas {
            width: 30; height: 30
            anchors.centerIn: parent
            anchors.verticalCenterOffset: 4
            property color a: Theme.accent
            property color t: Theme.text
            onAChanged: requestPaint()
            onTChanged: requestPaint()
            onPaint: {
                var c = getContext("2d");
                c.reset();
                var k = 30 / 32;
                c.lineWidth = 2.2 * k;
                c.strokeStyle = a;
                c.globalAlpha = 0.9;
                c.beginPath(); c.arc(16 * k, 16 * k, 10.5 * k, 0, Math.PI * 2); c.stroke();
                c.globalAlpha = 1;
                c.fillStyle = t; c.beginPath(); c.arc(16 * k, 16 * k, 4.2 * k, 0, Math.PI * 2); c.fill();
                c.fillStyle = a; c.beginPath(); c.arc(25.2 * k, 10.4 * k, 2.6 * k, 0, Math.PI * 2); c.fill();
            }
        }
        MouseArea { anchors.fill: parent; onClicked: Store.go("/") }
    }

    Column {
        anchors.top: brand.bottom
        anchors.horizontalCenter: parent.horizontalCenter
        spacing: rail.tight ? 2 : 4
        Repeater {
            model: rail.items
            RailItem {
                required property var modelData
                label: modelData.label
                icon: modelData.icon
                active: rail.current === modelData.section && Store.section !== "commands" || (Store.section === "commands" && rail.current === modelData.section)
                badge: rail.count(modelData.badge)
                accentBadge: modelData.badge === "sessions"
                tight: rail.tight
                onClicked: Store.go(modelData.path)
            }
        }
    }

    RailItem {
        visible: rail.height > 560
        anchors.bottom: parent.bottom
        anchors.bottomMargin: 10
        anchors.horizontalCenter: parent.horizontalCenter
        label: "Settings"
        icon: "settings"
        active: rail.current === "settings"
        tight: rail.tight
        onClicked: Store.go("/settings")
    }
}
