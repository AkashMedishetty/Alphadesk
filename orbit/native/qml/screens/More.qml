import QtQuick
import QtQuick.Layouts
import Orbit
import "../js/time.js" as T

// More: shortcuts and the notification list.
Screen {
    id: s
    gap: Theme.s5
    readonly property var notices: Store.notices.slice(0, 20)
    readonly property var toneOf: ({ urgent: "urgent", warn: "warn", success: "live", info: "accent" })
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
                model: [
                    { path: "/sessions", label: "Agents", icon: "sessions", meta: Store.liveSessions.length + " active", badge: Store.waitingSessions },
                    { path: "/reminders", label: "Reminders", icon: "reminders", meta: Store.reminders.filter(function (r) { return !r.done; }).length + " open", badge: Store.dueReminders },
                    { path: "/devices", label: "Devices", icon: "devices", meta: Store.devices.filter(function (d) { return d.online; }).length + " online", badge: 0 },
                    { path: "/settings", label: "Settings", icon: "settings", meta: "", badge: 0 }
                ]
                Row1 {
                    required property var modelData
                    required property int index
                    last: index === 3
                    onClicked: Store.go(modelData.path)
                    Icon { name: modelData.icon; color: Theme.text2 }
                    Txt { Layout.fillWidth: true; text: modelData.label; font.weight: Font.Medium }
                    Badge { count: modelData.badge }
                    Txt { text: modelData.meta; color: Theme.text3; font.pixelSize: Theme.tXs }
                    Icon { name: "chevron"; size: 18; color: Theme.text3 }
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
                    Dot { tone: s.toneOf[modelData.level] || "" }
                    Column {
                        Layout.fillWidth: true
                        Txt { width: parent.width; text: modelData.title; lines: 1; font.weight: modelData.read ? Font.Normal : Font.DemiBold }
                        Txt { visible: !!modelData.body; width: parent.width; text: modelData.body || ""; lines: 2; color: Theme.text2; font.pixelSize: Theme.tSm }
                    }
                    Txt { text: T.relative(modelData.createdAt, Store.now); color: Theme.text3; font.pixelSize: Theme.tXs }
                }
            }
        }
    }
    Empty { visible: !s.notices.length; text: "No notifications." }
}
