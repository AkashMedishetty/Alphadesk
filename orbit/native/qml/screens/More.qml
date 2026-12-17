import QtQuick
import QtQuick.Layouts
import Orbit
import "../js/time.js" as T

// More: shortcuts and the notification list.
Screen {
    id: s
    gap: Theme.s5
    readonly property var notices: Store.notices.slice(0, 20)
    readonly property var toneOf: ({ urgent: "urgent", warn: "warn", success: "success", info: "accent" })
    readonly property var shortcuts: [
        { path: "/sessions", label: "Agents", icon: "sessions", meta: Store.liveSessions.length + " active", badge: Store.waitingSessions },
        { path: "/reminders", label: "Reminders", icon: "reminders", meta: Store.reminders.filter(function (r) { return !r.done; }).length + " open", badge: Store.dueReminders },
        { path: "/devices", label: "Devices", icon: "devices", meta: Store.devices.filter(function (d) { return d.online; }).length + " online", badge: 0 }
    ].concat(Native.orbitOS ? [{ path: "/tablet", label: "This tablet", icon: "screen", meta: "", badge: 0 }] : [])
     .concat([{ path: "/settings", label: "Settings", icon: "settings", meta: "", badge: 0 }])
    function open(n) {
        if (!n.read) Store.optimistic("notices", n.id, { read: true }, function () { return Store.api("PATCH", "/notices/" + n.id, { read: true }); }, "Could not update");
        if (n.href) Store.go(n.href);
    }
    ScreenHead { title: "More" }
    Card {
        width: parent.width
        implicitHeight: mc.implicitHeight
        Column {
            id: mc
            width: parent.width
            Repeater {
                model: s.shortcuts
                Row1 {
                    required property var modelData
                    required property int index
                    last: index === s.shortcuts.length - 1
                    onClicked: Store.go(modelData.path)
                    Icon { name: modelData.icon; color: Theme.strong }
                    Txt { Layout.fillWidth: true; text: modelData.label; font.weight: Font.Medium }
                    Badge { count: modelData.badge }
                    MonoLabel { text: modelData.meta }
                    Icon { name: "chevron"; size: 16; color: Theme.text3 }
                }
            }
        }
    }
    SectionHead { title: "Notifications" }
    Card {
        visible: s.notices.length > 0
        width: parent.width
        implicitHeight: nc.implicitHeight
        Column {
            id: nc
            width: parent.width
            Repeater {
                model: s.notices
                Row1 {
                    required property var modelData
                    required property int index
                    last: index === s.notices.length - 1
                    onClicked: s.open(modelData)
                    Dot { Layout.alignment: Qt.AlignTop; Layout.topMargin: 7; tone: modelData.read ? "" : (s.toneOf[modelData.level] || "accent") }
                    Column {
                        Layout.fillWidth: true
                        spacing: 2
                        Txt { width: parent.width; text: modelData.title; lines: 2; font.weight: modelData.read ? Font.Normal : Font.Medium; color: modelData.read ? Theme.text2 : Theme.text }
                        Txt { visible: !!modelData.body; width: parent.width; text: modelData.body || ""; lines: 2; color: Theme.text2; font.pixelSize: Theme.tSm }
                    }
                    MonoLabel { Layout.alignment: Qt.AlignTop; Layout.topMargin: 3; text: T.relative(modelData.createdAt, Store.now) }
                }
            }
        }
    }
    Empty { visible: !s.notices.length; text: "No notifications." }
}
