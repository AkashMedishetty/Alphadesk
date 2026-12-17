import QtQuick
import Orbit

// Work-app navigation. Wide: a slim rail on the warm ground with the PhE mark on top.
// Narrow (`horizontal`): a bottom tab bar with five stops; the rest live under More.
Rectangle {
    id: rail
    property bool horizontal: false
    color: Theme.bg
    readonly property var allItems: [
        { path: "/", section: "", label: "Now", icon: "now", badge: "" },
        { path: "/approvals", section: "approvals", label: "Approvals", icon: "approvals", badge: "approvals" },
        { path: "/inbox", section: "inbox", label: "Inbox", icon: "inbox", badge: "inbox" },
        { path: "/events", section: "events", label: "Events", icon: "events", badge: "" },
        { path: "/sessions", section: "sessions", label: "Agents", icon: "sessions", badge: "sessions" },
        { path: "/reminders", section: "reminders", label: "Reminders", icon: "reminders", badge: "reminders" },
        { path: "/devices", section: "devices", label: "Devices", icon: "devices", badge: "" }
    ].concat(Native.orbitOS ? [{ path: "/tablet", section: "tablet", label: "Tablet", icon: "screen", badge: "" }] : [])
    readonly property var barItems: allItems.slice(0, 4).concat([{ path: "/more", section: "more", label: "More", icon: "more", badge: "more" }])
    readonly property var underMore: ["more", "sessions", "reminders", "devices", "settings", "tablet"]
    readonly property string current: Store.basePath.split("/").filter(Boolean)[0] || ""
    // labels go when the rail is short (split view below a landscape app)
    readonly property bool labels: horizontal || height >= 520
    readonly property int itemH: labels ? 54 : 44
    readonly property bool roomForSettings: !horizontal && height >= (labels ? 60 : 44) + (allItems.length + 1) * itemH + 12
    implicitWidth: horizontal ? 0 : 72
    implicitHeight: horizontal ? 70 : 0     // room below the labels for the home indicator

    function count(b) {
        switch (b) {
        case "approvals": return Store.pendingApprovals.length;
        case "inbox": return Store.unreadInbox;
        case "sessions": return Store.waitingSessions;
        case "reminders": return Store.dueReminders;
        case "more": return Store.waitingSessions + Store.dueReminders;
        }
        return 0;
    }
    function isActive(section) {
        if (horizontal && section === "more") return underMore.indexOf(current) >= 0;
        return current === section;
    }

    // hairline toward the content
    Rectangle { visible: !rail.horizontal; color: Theme.line; width: 1; height: parent.height; anchors.right: parent.right }
    Rectangle { visible: rail.horizontal; color: Theme.line; width: parent.width; height: 1 }

    // ── vertical rail ──
    Item {
        id: brand
        visible: !rail.horizontal
        width: rail.width
        height: rail.labels ? 58 : 44
        PheMark { width: 38; anchors.centerIn: parent; anchors.verticalCenterOffset: 2 }
        MouseArea { anchors.fill: parent; onClicked: Store.go("/") }
    }
    Column {
        visible: !rail.horizontal
        anchors.top: brand.bottom
        anchors.topMargin: rail.labels ? 2 : 0
        width: rail.width
        spacing: rail.labels && rail.height >= 640 ? 6 : 0
        Repeater {
            model: rail.horizontal ? [] : rail.allItems
            RailItem {
                required property var modelData
                width: rail.width
                label: modelData.label
                icon: modelData.icon
                active: rail.isActive(modelData.section)
                badge: rail.count(modelData.badge)
                showLabel: rail.labels
                onClicked: Store.go(modelData.path)
            }
        }
    }
    RailItem {
        visible: rail.roomForSettings
        anchors.bottom: parent.bottom
        anchors.bottomMargin: 8
        width: rail.width
        label: "Settings"
        icon: "settings"
        active: rail.current === "settings"
        showLabel: rail.labels
        onClicked: Store.go("/settings")
    }

    // ── bottom bar ──
    Row {
        visible: rail.horizontal
        anchors.horizontalCenter: parent.horizontalCenter
        y: 3
        Repeater {
            model: rail.horizontal ? rail.barItems : []
            RailItem {
                required property var modelData
                width: Math.min(96, rail.width / rail.barItems.length)
                horizontal: true
                label: modelData.label
                icon: modelData.icon
                active: rail.isActive(modelData.section)
                badge: rail.count(modelData.badge)
                onClicked: Store.go(modelData.path)
            }
        }
    }
}
