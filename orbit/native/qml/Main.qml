import QtQuick
import QtQuick.Window
import Orbit

// The Orbit OS shell: rail + command bar + screens (client/src/App.svelte), the command sheet
// overlay, day-of mode, onboarding, toasts and the on-screen keyboard.
Window {
    id: win
    width: 960
    height: Number(Native.env("ORBIT_TEST_HEIGHT") || 600)
    visible: true
    color: Theme.bg
    title: "Orbit"
    visibility: Native.env("ORBIT_WINDOWED") === "1" ? Window.Windowed : Window.FullScreen

    readonly property var baseParts: Store.basePath.split("/").filter(Boolean).map(decodeURIComponent)
    readonly property string dayOfId: baseParts[0] === "events" && baseParts[2] === "live" ? baseParts[1] : ""
    readonly property string overlayCommand: Store.section === "commands" && Store.parts.length > 1 ? Store.parts[1] : ""
    // Kept-alive top-level screens (instant tab switches); detail routes load fresh.
    readonly property var keep: ["", "approvals", "inbox", "events", "sessions", "reminders", "devices", "more", "settings", "tablet"]
    readonly property string keepKey: baseParts.length <= 1 && keep.indexOf(baseParts[0] || "") >= 0 ? (baseParts[0] || "") : "-"
    property var visited: ({ "": true })
    onKeepKeyChanged: if (keepKey !== "-" && !visited[keepKey]) { var v = Object.assign({}, visited); v[keepKey] = true; visited = v; }

    function screenUrl(key) {
        switch (key) {
        case "": return "screens/Now.qml";
        case "approvals": return "screens/Approvals.qml";
        case "inbox": return "screens/Inbox.qml";
        case "events": return "screens/Events.qml";
        case "sessions": return "screens/Sessions.qml";
        case "reminders": return "screens/Reminders.qml";
        case "devices": return "screens/Devices.qml";
        case "more": return "screens/More.qml";
        case "settings": return "screens/Settings.qml";
        case "tablet": return "screens/Tablet.qml";
        }
        return "";
    }

    Item {
        id: root
        anchors.left: parent.left
        anchors.right: parent.right
        anchors.top: parent.top
        anchors.bottom: kb.top

        Loader {
            anchors.fill: parent
            active: !Store.token
            source: "screens/Onboarding.qml"
        }

        Loader {
            anchors.fill: parent
            active: !!Store.token && win.dayOfId !== ""
            sourceComponent: Component { DayOf { eventId: win.dayOfId } }
        }

        Item {
            id: shell
            anchors.fill: parent
            visible: !!Store.token && win.dayOfId === ""

            Rail { id: rail; height: parent.height }

            Item {
                id: mainCol
                anchors.left: rail.right
                anchors.right: live.visible ? live.left : parent.right
                height: parent.height

                CommandBar {
                    id: bar
                    x: mainCol.width >= 900 ? Theme.s7 : Theme.s6
                    y: 14
                    width: mainCol.width - 2 * x
                    z: 10
                }

                Item {
                    id: content
                    anchors.top: bar.bottom
                    anchors.topMargin: 4
                    anchors.bottom: parent.bottom
                    width: parent.width

                    Repeater {
                        model: win.keep
                        Loader {
                            required property string modelData
                            anchors.fill: parent
                            active: !!Store.token && !!win.visited[modelData]
                            visible: win.keepKey === modelData
                            source: win.screenUrl(modelData)
                        }
                    }
                    Loader {
                        id: detail
                        anchors.fill: parent
                        active: !!Store.token && win.keepKey === "-" && win.dayOfId === ""
                        property string route: Store.basePath
                        onRouteChanged: load()
                        onActiveChanged: load()
                        function load() {
                            if (!active) return;
                            var p = win.baseParts;
                            var a = p[1] || "";
                            switch (p[0]) {
                            case "approvals": setSource("screens/Approvals.qml", { itemId: a }); break;
                            case "inbox": setSource("screens/Inbox.qml", { thread: a }); break;
                            case "events": setSource("screens/EventDetail.qml", { eventId: a }); break;
                            case "sessions": setSource("screens/SessionDetail.qml", { sessionId: a }); break;
                            default: setSource("screens/Now.qml", {});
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
            active: !!Store.token && win.overlayCommand !== ""
            z: 40
            sourceComponent: Component { CommandSheet { commandId: win.overlayCommand } }
        }

        Toasts { anchors.fill: parent; z: 60 }
    }

    Loader {
        id: kb
        anchors.left: parent.left
        anchors.right: parent.right
        anchors.bottom: parent.bottom
        height: item ? item.shownHeight : 0
        active: Native.env("QT_IM_MODULE") === "qtvirtualkeyboard"
        source: "components/Keyboard.qml"
    }

    // Headless screen tests: ORBIT_SHOTS="route,route,…" ORBIT_SHOT_DIR=… grabs each route.
    Timer {
        id: shots
        property var routes: Native.env("ORBIT_SHOTS") ? Native.env("ORBIT_SHOTS").split(",") : []
        property int i: -1
        interval: Number(Native.env("ORBIT_SHOT_DELAY") || 1500)
        running: routes.length > 0
        repeat: true
        onTriggered: {
            if (i >= 0) Native.grab(win, Native.env("ORBIT_SHOT_DIR") + "/" + (i < 10 ? "0" : "") + i + "-" + routes[i].replace(/[^a-z0-9]+/gi, "_") + ".png");
            i++;
            if (i >= routes.length) { Native.quit(); return; }
            var r = routes[i];
            if (r.indexOf("!ask:") === 0) Store.ask(r.slice(5)); // test hook: send a command
            else if (r.indexOf("!theme:") === 0) Store.setTheme(r.slice(7));
            else Store.go(r);
        }
    }
}
