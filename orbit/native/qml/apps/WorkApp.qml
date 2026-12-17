import QtQuick
import Orbit

// The Orbit work app: rail + command bar + screens, the command sheet and day-of mode
// (client/src/App.svelte). Its router is Store's.
Item {
    id: work
    function back() { if (Store.stack.length > 1) { Store.back("/"); return true; } return false; }

    readonly property var baseParts: Store.basePath.split("/").filter(Boolean).map(decodeURIComponent)
    readonly property string dayOfId: baseParts[0] === "events" && baseParts[2] === "live" ? baseParts[1] : ""
    readonly property string overlayCommand: Store.section === "commands" && Store.parts.length > 1 ? Store.parts[1] : ""
    readonly property var keep: ["", "approvals", "inbox", "events", "sessions", "reminders", "devices", "more", "settings", "tablet"]
    readonly property string keepKey: baseParts.length <= 1 && keep.indexOf(baseParts[0] || "") >= 0 ? (baseParts[0] || "") : "-"
    property var visited: ({ "": true })
    onKeepKeyChanged: if (keepKey !== "-" && !visited[keepKey]) { var v = Object.assign({}, visited); v[keepKey] = true; visited = v; }

    function screenUrl(key) {
        switch (key) {
        case "": return "../screens/Now.qml";
        case "approvals": return "../screens/Approvals.qml";
        case "inbox": return "../screens/Inbox.qml";
        case "events": return "../screens/Events.qml";
        case "sessions": return "../screens/Sessions.qml";
        case "reminders": return "../screens/Reminders.qml";
        case "devices": return "../screens/Devices.qml";
        case "more": return "../screens/More.qml";
        case "settings": return "../screens/Settings.qml";
        case "tablet": return "../screens/Tablet.qml";
        }
        return "";
    }

    Loader {
        anchors.fill: parent
        active: work.dayOfId !== ""
        z: 20
        sourceComponent: Component { DayOf { eventId: work.dayOfId } }
    }

    Item {
        id: shell
        anchors.fill: parent
        visible: work.dayOfId === ""

        // narrow (portrait, or a split pane): a bottom tab bar; otherwise a slim rail
        readonly property bool narrow: width < 640 && height >= 520

        Rail {
            id: rail
            horizontal: shell.narrow
            width: shell.narrow ? parent.width : implicitWidth
            height: shell.narrow ? implicitHeight : parent.height
            anchors.bottom: parent.bottom
            z: 11
        }

        Item {
            id: mainCol
            anchors.left: shell.narrow ? parent.left : rail.right
            anchors.right: live.visible ? live.left : parent.right
            anchors.top: parent.top
            anchors.bottom: shell.narrow ? rail.top : parent.bottom

            CommandBar {
                id: bar
                x: mainCol.width >= 640 ? Theme.s7 : Theme.s5
                y: 10
                width: mainCol.width - 2 * x
                z: 10
            }

            Item {
                anchors.top: bar.bottom
                anchors.topMargin: 2
                anchors.bottom: parent.bottom
                width: parent.width

                Repeater {
                    model: work.keep
                    Loader {
                        required property string modelData
                        anchors.fill: parent
                        active: !!work.visited[modelData]
                        visible: work.keepKey === modelData
                        source: work.screenUrl(modelData)
                    }
                }
                Loader {
                    id: detail
                    anchors.fill: parent
                    active: work.keepKey === "-" && work.dayOfId === ""
                    property string route: Store.basePath
                    onRouteChanged: load()
                    onActiveChanged: load()
                    function load() {
                        if (!active) return;
                        var p = work.baseParts;
                        var a = p[1] || "";
                        switch (p[0]) {
                        case "approvals": setSource("../screens/Approvals.qml", { itemId: a }); break;
                        case "inbox": setSource("../screens/Inbox.qml", { thread: a }); break;
                        case "events": setSource("../screens/EventDetail.qml", { eventId: a }); break;
                        case "sessions": setSource("../screens/SessionDetail.qml", { sessionId: a }); break;
                        default: setSource("../screens/Now.qml", {});
                        }
                    }
                }
                Pill {
                    anchors.horizontalCenter: parent.horizontalCenter
                    y: 8
                    z: 5
                    visible: Store.conn !== "live" && Store.hydrated
                    tone: Store.conn === "offline" ? "urgent" : "warn"
                    dot: true
                    pulse: tone === "warn"
                    text: Store.conn === "offline" ? "Offline" : Store.conn === "connecting" ? "Connecting" : "Reconnecting"
                }
            }
        }

        LiveColumn {
            id: live
            visible: shell.width >= 1100
            anchors.right: parent.right
            width: visible ? (shell.width >= 1360 ? 360 : shell.width >= 1200 ? 320 : 288) : 0
            height: parent.height
        }
    }

    Loader {
        anchors.fill: parent
        active: work.overlayCommand !== ""
        z: 40
        sourceComponent: Component { CommandSheet { commandId: work.overlayCommand } }
    }
}
