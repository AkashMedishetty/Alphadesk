import QtQuick
import QtQuick.Layouts
import Orbit
import "../js/derive.js" as D
import "../js/time.js" as T

// Home: clock + live widgets on the left, scenes and the app grid on the right.
Item {
    id: home
    readonly property date nowD: new Date(Store.now)
    readonly property var needs: D.needsYou(Store.approvals, Store.inbox, Store.reminders, nowD)
    readonly property var nextItem: {
        var tl = D.todayTimeline(Store.events, Store.runsheet, Store.reminders, nowD);
        for (var i = 0; i < tl.length; i++) if (!tl[i].done && Date.parse(tl[i].at) >= Store.now - 15 * 60000) return tl[i];
        return null;
    }
    readonly property var liveEvent: Store.events.filter(function (e) { return e.status === "live"; })[0]
    readonly property int agentsRunning: Store.liveSessions.length
    function badgeFor(id) {
        switch (id) {
        case "work": return Store.pendingApprovals.length;
        case "inbox": return Store.unreadInbox;
        case "agents": return Store.waitingSessions;
        case "reminders": return Store.dueReminders;
        }
        return 0;
    }

    // ── left: clock + widgets ──
    Column {
        id: left
        x: 36; y: 22
        width: Math.min(400, home.width * 0.42)
        spacing: 14
        Column {
            spacing: 0
            Txt { text: T.greeting(home.nowD) + (Store.me ? ", " + Store.me.user.name.split(" ")[0] : ""); color: "#c9cfdb"; font.pixelSize: Theme.tMd }
            Row {
                spacing: 8
                Txt { id: bigClock; text: T.fmtClock(home.nowD); color: "#ffffff"; font.pixelSize: 76; font.weight: Font.Light; font.letterSpacing: -3 }
                Txt { text: T.fmtAmPm(home.nowD); color: "#9aa3b2"; font.pixelSize: 22; anchors.baseline: bigClock.baseline }
            }
            Txt { text: T.fmtLongDate(home.nowD); color: "#9aa3b2"; font.pixelSize: Theme.tBase }
        }
        // Assistant (hidden until the redesign)
        Glass {
            visible: false
            width: parent.width
            height: 58
            RowLayout {
                anchors.fill: parent
                anchors.leftMargin: 10
                anchors.rightMargin: 16
                spacing: 10
                ArcReactor { size: 40 }
                Column {
                    Layout.fillWidth: true
                    Txt { text: "Jarvis"; color: "#bfe9ff"; font.weight: Font.DemiBold }
                    Txt { text: "Ask, brief me, or tell me what to do"; color: "#8aa3b3"; font.pixelSize: Theme.tXs }
                }
                Icon { name: "chevron"; size: 18; color: "#8aa3b3" }
            }
            MouseArea { anchors.fill: parent; onClicked: Sys.assistant = true }
        }
        // Needs you
        Glass {
            width: parent.width
            height: 78
            visible: !!Store.token
            Row {
                anchors.fill: parent
                anchors.margins: 6
                Repeater {
                    model: [
                        { n: home.needs.approvals, label: "to approve", tone: "warn", route: "/approvals" },
                        { n: home.needs.urgent, label: "urgent", tone: "urgent", route: "/inbox?f=urgent" },
                        { n: home.needs.due, label: "due soon", tone: "accent", route: "/reminders" }
                    ]
                    Item {
                        required property var modelData
                        width: parent.width / 3
                        height: parent.height
                        Column {
                            anchors.centerIn: parent
                            Txt { text: modelData.n; anchors.horizontalCenter: parent.horizontalCenter; font.pixelSize: 28; font.weight: Font.DemiBold; color: modelData.n ? Theme.tone(modelData.tone) : "#7d8696" }
                            Txt { text: modelData.label; anchors.horizontalCenter: parent.horizontalCenter; font.pixelSize: Theme.tXs; color: "#b5bccb" }
                        }
                        MouseArea { anchors.fill: parent; onClicked: Sys.open("work", modelData.route) }
                    }
                }
            }
        }
        // Next up / live event
        Glass {
            width: parent.width
            height: 76
            visible: !!Store.token
            Column {
                x: 16
                anchors.verticalCenter: parent.verticalCenter
                width: parent.width - 32
                spacing: 3
                Row {
                    spacing: 8
                    Pill { visible: !!home.liveEvent; text: "Live"; tone: "success"; dot: true; pulse: true }
                    Txt { text: home.liveEvent ? "" : "NEXT UP"; visible: !home.liveEvent; color: "#9aa3b2"; font.pixelSize: Theme.tXs; font.weight: Font.DemiBold; font.letterSpacing: 1 }
                    Txt { visible: !!home.nextItem && !home.liveEvent; text: home.nextItem ? T.fmtTime(home.nextItem.at) : ""; color: "#9aa3b2"; font.pixelSize: Theme.tXs }
                }
                Txt {
                    width: parent.width; lines: 1
                    text: home.liveEvent ? home.liveEvent.title : home.nextItem ? home.nextItem.title : "Nothing else today"
                    color: "#ffffff"; font.pixelSize: Theme.tMd; font.weight: Font.DemiBold
                }
            }
            MouseArea {
                anchors.fill: parent
                onClicked: home.liveEvent ? Sys.open("work", "/events/" + home.liveEvent.id + "/live") : home.nextItem ? Sys.open("work", home.nextItem.href) : Sys.open("work", "/")
            }
        }
        // Agents
        Glass {
            width: parent.width
            height: 56
            visible: !!Store.token
            RowLayout {
                anchors.fill: parent
                anchors.leftMargin: 16
                anchors.rightMargin: 16
                spacing: 10
                Icon { name: "sessions"; size: 18; color: "#c7b5ff" }
                Txt { Layout.fillWidth: true; text: home.agentsRunning ? home.agentsRunning + " agent" + (home.agentsRunning === 1 ? "" : "s") + " working" : "No agents running"; color: "#e6e9f0"; font.pixelSize: Theme.tSm }
                Dot { visible: home.agentsRunning > 0; tone: "accent"; pulse: true }
            }
            MouseArea { anchors.fill: parent; onClicked: Sys.open("agents") }
        }
    }

    // ── right: scenes + app grid ──
    Column {
        x: left.x + left.width + 40
        y: 26
        width: home.width - x - 30
        spacing: 18
        Txt { text: "SCENES"; color: "#9aa3b2"; font.pixelSize: Theme.tXs; font.weight: Font.DemiBold; font.letterSpacing: 1.2 }
        Flickable {
            width: parent.width
            height: 40
            contentWidth: sceneRow.implicitWidth
            clip: true
            boundsBehavior: Flickable.StopAtBounds
            Row {
                id: sceneRow
                spacing: 8
                Repeater {
                    model: Sys.scenes
                    Rectangle {
                        required property var modelData
                        readonly property bool on: Sys.scene === modelData.id
                        height: 40
                        width: sr.implicitWidth + 26
                        radius: 20
                        color: on ? modelData.color : Qt.rgba(1, 1, 1, 0.08)
                        border.width: on ? 0 : 1
                        border.color: Qt.rgba(1, 1, 1, 0.12)
                        Row {
                            id: sr
                            anchors.centerIn: parent
                            spacing: 7
                            Icon { name: modelData.icon; size: 16; color: "#ffffff"; anchors.verticalCenter: parent.verticalCenter }
                            Txt { text: modelData.name; color: "#ffffff"; font.pixelSize: Theme.tSm; font.weight: Font.Medium; anchors.verticalCenter: parent.verticalCenter }
                        }
                        MouseArea { anchors.fill: parent; onClicked: Sys.setScene(modelData.id) }
                    }
                }
            }
        }
        Txt { text: "APPS"; color: "#9aa3b2"; font.pixelSize: Theme.tXs; font.weight: Font.DemiBold; font.letterSpacing: 1.2 }
        Grid {
            columns: Math.max(3, Math.floor(parent.width / 104))
            columnSpacing: Math.max(0, (parent.width - columns * 90) / Math.max(1, columns - 1))
            rowSpacing: 16
            Repeater {
                model: Sys.apps
                AppIcon {
                    required property var modelData
                    app: modelData
                    badge: home.badgeFor(modelData.id)
                    opacity: modelData.needsHub && !Store.token ? 0.4 : 1
                    onClicked: Sys.open(modelData.id)
                }
            }
        }
    }
}
