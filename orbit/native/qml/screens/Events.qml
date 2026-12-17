import QtQuick
import QtQuick.Layouts
import Orbit
import "../js/derive.js" as D
import "../js/labels.js" as L
import "../js/time.js" as T

// Events: upcoming / live / leads / done as cards.
Screen {
    id: s
    gap: Theme.s4
    readonly property var tabs: [["upcoming", "Upcoming"], ["live", "Live"], ["leads", "Leads"], ["done", "Done"]]
    readonly property var groups: {
        var g = { upcoming: [], live: [], leads: [], done: [] };
        Store.events.forEach(function (e) { g[D.eventBucket(e)].push(e); });
        g.done = g.done.slice().reverse().slice(0, 60);
        return g;
    }
    property string tab: Store.events.some(function (e) { return e.status === "live"; }) ? "live" : "upcoming"
    property int limit: 100
    readonly property var all: groups[tab]
    readonly property var list: all.slice(0, limit)

    ScreenHead { title: "Events" }
    Row {
        spacing: Theme.s2
        Repeater {
            model: s.tabs
            Chip { required property var modelData; text: modelData[1]; count: String(s.groups[modelData[0]].length); dot: modelData[0] === "live" && s.groups.live.length > 0; checked: s.tab === modelData[0]; onClicked: { s.tab = modelData[0]; s.limit = 100; } }
        }
    }
    Grid {
        visible: s.list.length > 0
        width: parent.width
        columns: width >= 640 ? 2 : 1
        columnSpacing: 12
        rowSpacing: 12
        Repeater {
            model: s.list
            Card {
                required property var modelData
                width: (s.innerWidth - 12 * (parent.columns - 1)) / parent.columns
                implicitHeight: Math.max(96, info.implicitHeight + 32)
                border.color: modelData.status === "live" ? Qt.rgba(Theme.success.r, Theme.success.g, Theme.success.b, 0.4) : Theme.line
                Rectangle {
                    id: dbox
                    x: 16; y: 16
                    width: 52; height: 56; radius: 12
                    color: Theme.surface2
                    Column {
                        anchors.centerIn: parent
                        Txt { text: T.fmtMonth(modelData.startsAt).toUpperCase(); font.pixelSize: 10; font.weight: Font.DemiBold; color: Theme.accent; anchors.horizontalCenter: parent.horizontalCenter }
                        Txt { text: T.fmtDayNum(modelData.startsAt); font.pixelSize: Theme.tLg + 2; font.weight: Font.DemiBold; anchors.horizontalCenter: parent.horizontalCenter }
                    }
                }
                Column {
                    id: info
                    x: 84; y: 16
                    width: parent.width - 100
                    spacing: 5
                    Txt { width: parent.width; text: modelData.title; lines: 2; font.weight: Font.DemiBold }
                    Txt { width: parent.width; text: modelData.client + (modelData.venue ? " · " + modelData.venue : ""); lines: 1; color: Theme.text2; font.pixelSize: Theme.tSm }
                    Flow {
                        width: parent.width
                        spacing: 8
                        Pill { text: modelData.status; tone: L.STATUS_TONE[modelData.status] || "" }
                        Txt { text: T.fmtDay(modelData.startsAt) + " · " + T.fmtTime(modelData.startsAt); color: Theme.text3; font.pixelSize: Theme.tXs; height: 22; verticalAlignment: Text.AlignVCenter }
                        Txt { visible: !!modelData.budget; text: D.money(modelData.budget, modelData.currency); color: Theme.text3; font.pixelSize: Theme.tXs; height: 22; verticalAlignment: Text.AlignVCenter }
                    }
                    Row {
                        visible: modelData.issues.length > 0
                        spacing: 6
                        Icon { name: "alert"; size: 14; color: Theme.warn }
                        Txt { width: info.width - 20; text: (modelData.issues[0] || "") + (modelData.issues.length > 1 ? " +" + (modelData.issues.length - 1) : ""); lines: 1; color: Theme.warn; font.pixelSize: Theme.tXs }
                    }
                }
                Press { onClicked: Store.go("/events/" + modelData.id) }
            }
        }
    }
    Btn { visible: s.all.length > s.limit; kind: "ghost"; small: true; text: "Show " + Math.min(100, s.all.length - s.limit) + " more"; onClicked: s.limit += 100 }
    Empty { visible: !s.list.length; icon: "events"; text: "No " + (s.tabs.filter(function (t) { return t[0] === s.tab; })[0] || ["", ""])[1].toLowerCase() + " events." }
}
