import QtQuick
import QtQuick.Layouts
import Orbit
import "../js/derive.js" as D
import "../js/time.js" as T

// Home: greeting + clock, what needs you, live event, today's timeline, agents, next 7 days.
Screen {
    id: s
    readonly property date nowD: new Date(Store.now)
    readonly property string name: Store.me && Store.me.user ? Store.me.user.name.split(" ")[0] : ""
    readonly property var needs: D.needsYou(Store.approvals, Store.inbox, Store.reminders, nowD)
    readonly property var timeline: D.todayTimeline(Store.events, Store.runsheet, Store.reminders, nowD)
    readonly property int nowIdx: { for (var i = 0; i < timeline.length; i++) if (Date.parse(timeline[i].at) > Store.now) return i; return -1; }
    property bool showEarlier: false
    readonly property int pastCount: nowIdx === -1 ? timeline.length : nowIdx
    readonly property int hiddenCount: showEarlier ? 0 : Math.max(0, pastCount - 1)
    readonly property var week: D.upcomingEvents(Store.events, nowD, 7).filter(function (e) { return e.status !== "live"; }).slice(0, 8)
    readonly property var liveEvent: Store.events.filter(function (e) { return e.status === "live"; })[0]
    readonly property var liveFocus: liveEvent ? D.dayOfFocus(Store.runsheet.filter(function (r) { return r.eventId === liveEvent.id; }), Store.now) : null
    readonly property var agents: Store.sessions.filter(function (x) { return x.state !== "done" && x.state !== "stopped"; }).slice(0, 6)
    readonly property bool allClear: needs.approvals + needs.urgent + needs.due === 0
    readonly property var rows: {
        var out = [];
        if (pastCount > 1) out.push({ type: "earlier" });
        for (var j = hiddenCount; j < timeline.length; j++) {
            if (j === nowIdx) out.push({ type: "now" });
            out.push({ type: "item", item: timeline[j], past: nowIdx !== -1 ? j < nowIdx : true });
        }
        if (nowIdx === -1 && timeline.length) out.push({ type: "now" });
        return out;
    }

    // ── hero ──
    RowLayout {
        width: parent.width
        Column {
            Layout.fillWidth: true
            spacing: 2
            Txt { text: T.greeting(s.nowD) + (s.name ? ", " + s.name : ""); color: Theme.text2; font.pixelSize: Theme.tMd }
            Row {
                spacing: 6
                Txt { text: T.fmtClock(s.nowD); font.pixelSize: Theme.t3xl; font.weight: Font.DemiBold; font.letterSpacing: -2 }
                Txt { text: T.fmtAmPm(s.nowD); font.pixelSize: Theme.tLg; color: Theme.text3; anchors.baseline: parent.children[0].baseline }
            }
            Txt { text: T.fmtLongDate(s.nowD); color: Theme.text3; font.pixelSize: Theme.tBase }
        }
        Row {
            Layout.alignment: Qt.AlignTop
            spacing: 8
            Pill { visible: Store.mockAI; text: "Demo AI"; tone: "accent" }
            ConnPill { }
        }
    }

    // ── needs you ──
    Card {
        visible: s.allClear && Store.hydrated
        width: parent.width
        implicitHeight: 56
        Row {
            anchors.verticalCenter: parent.verticalCenter
            x: 16
            spacing: 10
            Icon { name: "check"; size: 18; color: Theme.success }
            Txt { text: "Nothing needs you right now."; color: Theme.text2 }
        }
    }
    Row {
        visible: !(s.allClear && Store.hydrated)
        width: parent.width
        spacing: 12
        Repeater {
            model: [
                { n: s.needs.approvals, label: s.needs.approvals === 1 ? "approval" : "approvals", icon: "approvals", href: "/approvals", tone: "warn" },
                { n: s.needs.urgent, label: "urgent", icon: "inbox", href: "/inbox?f=urgent", tone: "urgent" },
                { n: s.needs.due, label: "due soon", icon: "bell", href: "/reminders", tone: "accent" }
            ]
            Rectangle {
                required property var modelData
                width: (s.innerWidth - 24) / 3
                height: 92
                radius: Theme.r
                color: modelData.n ? Theme.toneSoft(modelData.tone) : Theme.surface
                border.width: 1
                border.color: modelData.n ? "transparent" : Theme.line
                Column {
                    x: 16
                    anchors.verticalCenter: parent.verticalCenter
                    spacing: 4
                    Txt { text: modelData.n; font.pixelSize: Theme.t2xl; font.weight: Font.DemiBold; color: modelData.n ? Theme.tone(modelData.tone) : Theme.text3 }
                    Row {
                        spacing: 6
                        Icon { name: modelData.icon; size: 15; color: modelData.n ? Theme.tone(modelData.tone) : Theme.text3; anchors.verticalCenter: parent.verticalCenter }
                        Txt { text: modelData.label; font.pixelSize: Theme.tSm; color: modelData.n ? Theme.text2 : Theme.text3 }
                    }
                }
                Press { onClicked: Store.go(modelData.href) }
            }
        }
    }

    // ── live event ──
    Card {
        visible: !!s.liveEvent
        width: parent.width
        border.color: Qt.rgba(Theme.success.r, Theme.success.g, Theme.success.b, 0.35)
        implicitHeight: le.implicitHeight + 36
        Column {
            id: le
            x: 18; y: 18
            width: parent.width - 36
            spacing: 14
            Row {
                spacing: 10
                Pill { text: "Live"; tone: "success"; dot: true; pulse: true }
                Txt { text: s.liveEvent ? s.liveEvent.title : ""; font.weight: Font.DemiBold; font.pixelSize: Theme.tMd; lines: 1; width: le.width - 80
                      MouseArea { anchors.fill: parent; onClicked: Store.go("/events/" + s.liveEvent.id) } }
            }
            Row {
                width: parent.width
                spacing: 16
                Column {
                    width: (parent.width - 16) / 2
                    spacing: 2
                    Txt { text: "NOW"; color: Theme.text3; font.pixelSize: Theme.tXs; font.weight: Font.DemiBold; font.letterSpacing: 1 }
                    Txt { width: parent.width; text: s.liveFocus && s.liveFocus.current ? s.liveFocus.current.title : "—"; lines: 2; font.weight: Font.DemiBold }
                }
                Column {
                    width: (parent.width - 16) / 2
                    spacing: 2
                    Txt { text: "NEXT" + (s.liveFocus && s.liveFocus.next ? " · " + T.relative(D.runAt(s.liveFocus.next), Store.now) : ""); color: Theme.text3; font.pixelSize: Theme.tXs; font.weight: Font.DemiBold; font.letterSpacing: 1 }
                    Txt { width: parent.width; text: s.liveFocus && s.liveFocus.next ? s.liveFocus.next.title : "Nothing scheduled"; lines: 2; font.weight: Font.DemiBold }
                }
            }
            Row {
                visible: !!s.liveEvent && s.liveEvent.issues.length > 0
                spacing: 8
                Icon { name: "alert"; size: 15; color: Theme.warn }
                Txt { text: s.liveEvent && s.liveEvent.issues.length ? s.liveEvent.issues[0] : ""; color: Theme.warn; font.pixelSize: Theme.tSm }
            }
            Btn { width: parent.width; kind: "primary"; icon: "play"; iconSize: 16; text: "Day-of mode"; onClicked: Store.go("/events/" + s.liveEvent.id + "/live") }
        }
    }

    // ── today + side column ──
    Row {
        width: parent.width
        spacing: 24
        readonly property bool twoCol: s.innerWidth >= 760
        Column {
            width: parent.twoCol ? (parent.width - 24) * 0.56 : parent.width
            spacing: 12
            SectionHead { title: "Today"; extra: s.timeline.filter(function (t) { return !t.done; }).length + " open" }
            Card {
                visible: s.timeline.length > 0
                width: parent.width
                implicitHeight: tl.implicitHeight + 12
                Column {
                    id: tl
                    y: 6
                    width: parent.width
                    Repeater {
                        model: s.rows
                        Loader {
                            required property var modelData
                            width: tl.width
                            sourceComponent: modelData.type === "earlier" ? earlierC : modelData.type === "now" ? nowC : itemC
                            property var row: modelData
                        }
                    }
                }
            }
            Empty { visible: !s.timeline.length && Store.hydrated; icon: "events"; text: "A clear day. Ask Orbit to plan something." }
        }
        Column {
            width: parent.twoCol ? (parent.width - 24) * 0.44 : parent.width
            spacing: 24
            Column {
                visible: s.agents.length > 0
                width: parent.width
                spacing: 12
                SectionHead { title: "Agents"; link: "All"; onLinkClicked: Store.go("/sessions") }
                Repeater { model: s.agents; SessionCard { required property var modelData; session: modelData; width: parent.width } }
            }
            Column {
                width: parent.width
                spacing: 12
                SectionHead { title: "Next 7 days"; link: "All events"; onLinkClicked: Store.go("/events") }
                Card {
                    visible: s.week.length > 0
                    width: parent.width
                    implicitHeight: wk.implicitHeight
                    Column {
                        id: wk
                        width: parent.width
                        Repeater {
                            model: s.week
                            Row1 {
                                required property var modelData
                                required property int index
                                last: index === s.week.length - 1
                                onClicked: Store.go("/events/" + modelData.id)
                                Rectangle {
                                    readonly property bool today: T.dayKey(modelData.startsAt) === T.dayKey(s.nowD)
                                    width: 44; height: 44; radius: 10
                                    color: today ? Theme.accentSoft : Theme.surface2
                                    Column {
                                        anchors.centerIn: parent
                                        Txt { text: T.fmtWeekday(modelData.startsAt).toUpperCase(); font.pixelSize: 10; font.weight: Font.DemiBold; color: parent.parent.today ? Theme.accent : Theme.text3; anchors.horizontalCenter: parent.horizontalCenter }
                                        Txt { text: T.fmtDayNum(modelData.startsAt); font.pixelSize: Theme.tMd; font.weight: Font.DemiBold; color: parent.parent.today ? Theme.accent : Theme.text; anchors.horizontalCenter: parent.horizontalCenter }
                                    }
                                }
                                Column {
                                    Layout.fillWidth: true
                                    spacing: 2
                                    Txt { width: parent.width; text: modelData.title; lines: 1; font.weight: Font.Medium }
                                    Txt { width: parent.width; text: T.fmtTime(modelData.startsAt) + (modelData.venue ? " · " + modelData.venue : ""); lines: 1; color: Theme.text2; font.pixelSize: Theme.tSm }
                                }
                                Pill { visible: modelData.issues.length > 0; tone: "warn"; icon: "alert"; text: String(modelData.issues.length) }
                            }
                        }
                    }
                }
                Empty { visible: !s.week.length && Store.hydrated; text: "No events in the next week." }
            }
        }
    }

    Component {
        id: earlierC
        Item {
            height: 40
            Row {
                x: 16
                anchors.verticalCenter: parent.verticalCenter
                spacing: 6
                Txt { text: s.showEarlier ? "Hide earlier" : s.hiddenCount + " earlier today"; color: Theme.text3; font.pixelSize: Theme.tXs; font.weight: Font.DemiBold }
                Icon { name: "down"; size: 14; color: Theme.text3; rotation: s.showEarlier ? 180 : 0; anchors.verticalCenter: parent.verticalCenter }
            }
            MouseArea { anchors.fill: parent; onClicked: s.showEarlier = !s.showEarlier }
        }
    }
    Component {
        id: nowC
        Item {
            height: 22
            Rectangle { x: 82; width: 9; height: 9; radius: 4.5; color: Theme.urgent; anchors.verticalCenter: parent.verticalCenter }
            Rectangle { x: 90; width: parent.width - 106; height: 1.5; color: Theme.urgent; anchors.verticalCenter: parent.verticalCenter; opacity: 0.7 }
            Txt { x: 16; text: T.fmtTime(s.nowD); color: Theme.urgent; font.pixelSize: Theme.tXs; font.weight: Font.DemiBold; anchors.verticalCenter: parent.verticalCenter }
        }
    }
    Component {
        id: itemC
        Item {
            readonly property var it: parent ? parent.row.item : null
            readonly property bool past: parent ? parent.row.past : false
            height: Math.max(54, body.implicitHeight + 16)
            opacity: it && it.done ? 0.55 : past ? 0.8 : 1
            Txt { x: 16; y: 15; width: 62; text: it ? T.fmtTime(it.at) : ""; color: Theme.text3; font.pixelSize: Theme.tXs }
            Rectangle {
                x: 82; y: 19; width: 9; height: 9; radius: 4.5
                color: !it ? Theme.text3 : it.kind === "event" ? Theme.accent : it.kind === "reminder" ? Theme.warn : Theme.text3
                border.width: it && it.done ? 0 : 0
            }
            Column {
                id: body
                x: 104
                y: 12
                width: parent.width - 104 - 16 - 80
                spacing: 2
                Row {
                    spacing: 6
                    width: parent.width
                    Dot { visible: !!(it && it.live); tone: "live"; pulse: true; anchors.verticalCenter: parent.verticalCenter }
                    Txt { width: parent.width - (it && it.live ? 14 : 0); text: it ? it.title : ""; lines: 1; font.weight: Font.Medium; font.strikeout: !!(it && it.done) }
                }
                Row {
                    visible: !!(it && (it.sub || it.delayedMin))
                    spacing: 6
                    Txt { visible: !!(it && it.delayedMin); text: it ? "+" + it.delayedMin + " min" : ""; color: Theme.warn; font.pixelSize: Theme.tXs; font.weight: Font.DemiBold }
                    Txt { text: it ? (it.sub || "") : ""; width: body.width - 60; lines: 1; color: Theme.text2; font.pixelSize: Theme.tXs }
                }
            }
            MouseArea { x: 0; width: parent.width - 70; height: parent.height; onClicked: Store.go(it.href) }
            Check {
                visible: !!(it && it.kind === "reminder")
                anchors.right: parent.right
                anchors.rightMargin: 16
                anchors.verticalCenter: parent.verticalCenter
                on: !!(it && it.done)
                onClicked: { var r = Store.reminders_[it.id]; if (r) Store.toggleReminder(r); }
            }
            Txt {
                visible: !!(it && it.kind !== "reminder")
                anchors.right: parent.right
                anchors.rightMargin: 16
                anchors.verticalCenter: parent.verticalCenter
                text: it && it.kind === "event" ? "EVENT" : "RUN-SHEET"
                color: Theme.text3
                font.pixelSize: 10
                font.weight: Font.DemiBold
                font.letterSpacing: 0.6
            }
        }
    }
}
