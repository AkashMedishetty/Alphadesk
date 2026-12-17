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

    // ── hero: date, greeting, the time ──
    RowLayout {
        width: parent.width
        spacing: Theme.s3
        Column {
            Layout.fillWidth: true
            spacing: 6
            MonoLabel { text: T.fmtLongDate(s.nowD); color: Theme.text2 }
            Txt {
                width: parent.width
                text: T.greeting(s.nowD) + (s.name ? ", " + s.name : "") + "."
                font.pixelSize: s.innerWidth < 520 ? 28 : 34; font.weight: Font.Medium; font.letterSpacing: -1.1
                lines: 2
            }
        }
        Row {
            Layout.alignment: Qt.AlignTop
            spacing: 8
            Pill { visible: Store.mockAI; text: "Demo AI" }
            ConnPill { }
        }
    }

    // ── what waits on you ──
    Card {
        visible: s.allClear && Store.hydrated
        width: parent.width
        implicitHeight: 60
        Row {
            anchors.verticalCenter: parent.verticalCenter
            x: 20
            spacing: 12
            Dot { tone: "accent"; anchors.verticalCenter: parent.verticalCenter }
            Txt { text: "Nothing needs you right now."; color: Theme.text2; anchors.verticalCenter: parent.verticalCenter }
        }
    }
    Row {
        visible: !(s.allClear && Store.hydrated)
        width: parent.width
        spacing: 10
        Repeater {
            model: [
                { n: s.needs.approvals, label: s.needs.approvals === 1 ? "Approval" : "Approvals", href: "/approvals", tone: "accent" },
                { n: s.needs.urgent, label: "Urgent", href: "/inbox?f=urgent", tone: "urgent" },
                { n: s.needs.due, label: "Due soon", href: "/reminders", tone: "accent" }
            ]
            Card {
                required property var modelData
                width: (s.innerWidth - 20) / 3
                height: 88
                Column {
                    x: 18; y: 15
                    spacing: 5
                    Txt { text: modelData.n; font.pixelSize: 30; font.weight: Font.Medium; font.letterSpacing: -1; color: modelData.n ? Theme.text : Theme.text3 }
                    Row {
                        spacing: 6
                        Dot { visible: modelData.n > 0; tone: modelData.tone; size: 6; anchors.verticalCenter: parent.verticalCenter }
                        MonoLabel { text: modelData.label }
                    }
                }
                Press { onClicked: Store.go(modelData.href) }
            }
        }
    }

    // ── live event: now, next, the cue as a monoline with the dot at how far through it is ──
    Card {
        visible: !!s.liveEvent
        width: parent.width
        implicitHeight: le.implicitHeight + 40
        readonly property var cur: s.liveFocus ? s.liveFocus.current : null
        readonly property real frac: cur && cur.durationMin ? Math.max(0, Math.min(1, (Store.now - D.runAt(cur)) / (cur.durationMin * 60000))) : 0
        Column {
            id: le
            x: 20; y: 20
            width: parent.width - 40
            spacing: 14
            RowLayout {
                width: parent.width
                spacing: 10
                Pill { text: "Live"; tone: "accent"; dot: true; pulse: true }
                Txt {
                    Layout.fillWidth: true
                    text: s.liveEvent ? s.liveEvent.title : ""
                    font.weight: Font.Medium; font.pixelSize: Theme.tMd; lines: 1
                    MouseArea { anchors.fill: parent; onClicked: Store.go("/events/" + s.liveEvent.id) }
                }
            }
            Grid {
                width: parent.width
                columns: width >= 420 ? 2 : 1
                columnSpacing: 20
                rowSpacing: 12
                Column {
                    width: (parent.width - (parent.columns - 1) * 20) / parent.columns
                    spacing: 4
                    MonoLabel { text: "Now"; color: Theme.accent }
                    Txt { width: parent.width; text: s.liveFocus && s.liveFocus.current ? s.liveFocus.current.title : "Waiting to start"; lines: 2; font.weight: Font.Medium }
                }
                Column {
                    width: (parent.width - (parent.columns - 1) * 20) / parent.columns
                    spacing: 4
                    MonoLabel { text: "Next" + (s.liveFocus && s.liveFocus.next ? " · " + T.relative(D.runAt(s.liveFocus.next), Store.now) : "") }
                    Txt { width: parent.width; text: s.liveFocus && s.liveFocus.next ? s.liveFocus.next.title : "Nothing scheduled"; lines: 2; color: Theme.text2 }
                }
            }
            Item {
                visible: !!parent.parent.cur && parent.parent.cur.durationMin > 0
                width: parent.width
                height: 12
                readonly property real frac: parent.parent.frac
                Rectangle { y: 4; width: parent.width; height: 4; radius: 2; color: Theme.surface3 }
                Rectangle { y: 4; width: Math.max(4, parent.width * parent.frac); height: 4; radius: 2; color: Theme.strong }
                Rectangle { x: Math.max(0, parent.width * parent.frac - 6); y: 0; width: 12; height: 12; radius: 6; color: Theme.accent }
            }
            Row {
                visible: !!s.liveEvent && s.liveEvent.issues.length > 0
                width: parent.width
                spacing: 10
                Dot { tone: "warn"; anchors.verticalCenter: parent.verticalCenter }
                Txt { width: parent.width - 20; text: s.liveEvent && s.liveEvent.issues.length ? s.liveEvent.issues[0] : ""; color: Theme.warn; font.pixelSize: Theme.tSm + 1; lines: 2 }
            }
            Btn { width: parent.width; kind: "primary"; icon: "play"; iconSize: 16; text: "Open day-of mode"; onClicked: Store.go("/events/" + s.liveEvent.id + "/live") }
        }
    }

    // ── today + side column ──
    Grid {
        id: cols
        width: parent.width
        readonly property bool twoCol: s.innerWidth >= 760
        columns: twoCol ? 2 : 1
        columnSpacing: 24
        rowSpacing: 24
        Column {
            width: cols.twoCol ? (cols.width - 24) * 0.56 : cols.width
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
            width: cols.twoCol ? (cols.width - 24) * 0.44 : cols.width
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
                                Column {
                                    readonly property bool today: T.dayKey(modelData.startsAt) === T.dayKey(s.nowD)
                                    Layout.preferredWidth: 40
                                    spacing: 1
                                    MonoLabel { text: T.fmtWeekday(modelData.startsAt); color: parent.today ? Theme.accent : Theme.text3; anchors.horizontalCenter: parent.horizontalCenter }
                                    Txt { text: T.fmtDayNum(modelData.startsAt); font.pixelSize: Theme.tLg; font.weight: Font.Medium; color: parent.today ? Theme.accent : Theme.text; anchors.horizontalCenter: parent.horizontalCenter }
                                }
                                Column {
                                    Layout.fillWidth: true
                                    spacing: 3
                                    Txt { width: parent.width; text: modelData.title; lines: 1; font.weight: Font.Medium }
                                    Row {
                                        width: parent.width
                                        spacing: 8
                                        MonoLabel { id: wkT; text: T.fmtTime(modelData.startsAt); anchors.verticalCenter: parent.verticalCenter }
                                        Txt { width: parent.width - wkT.width - 8; text: modelData.venue || ""; lines: 1; color: Theme.text2; font.pixelSize: Theme.tSm; anchors.verticalCenter: parent.verticalCenter }
                                    }
                                }
                                Pill { visible: modelData.issues.length > 0; tone: "warn"; dot: true; text: String(modelData.issues.length) }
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
            height: 42
            Row {
                x: 18
                anchors.verticalCenter: parent.verticalCenter
                spacing: 8
                MonoLabel { text: s.showEarlier ? "Hide earlier" : s.hiddenCount + " earlier today"; anchors.verticalCenter: parent.verticalCenter }
                Icon { name: "down"; size: 13; color: Theme.text3; rotation: s.showEarlier ? 180 : 0; anchors.verticalCenter: parent.verticalCenter }
            }
            MouseArea { anchors.fill: parent; onClicked: s.showEarlier = !s.showEarlier }
        }
    }
    // the now line: the spark dot on a blue hairline
    Component {
        id: nowC
        Item {
            height: 24
            MonoLabel { x: 18; text: T.fmtTime(s.nowD); color: Theme.accent; anchors.verticalCenter: parent.verticalCenter }
            Rectangle { x: 86; width: 10; height: 10; radius: 5; color: Theme.accent; anchors.verticalCenter: parent.verticalCenter }
            Rectangle { x: 96; width: parent.width - 114; height: 1; color: Theme.accent; anchors.verticalCenter: parent.verticalCenter }
        }
    }
    Component {
        id: itemC
        Item {
            readonly property var it: parent ? parent.row.item : null
            readonly property bool past: parent ? parent.row.past : false
            readonly property bool narrowRow: width < 400
            height: Math.max(56, body.implicitHeight + 20)
            opacity: it && it.done ? 0.5 : past ? 0.75 : 1
            MonoLabel { x: 18; y: 19; width: 64; text: it ? T.fmtTime(it.at) : ""; color: Theme.text2 }
            Rectangle {
                x: 88; y: 21; width: 7; height: 7; radius: 3.5
                color: !it ? Theme.text3 : it.kind === "event" ? Theme.accent : it.kind === "reminder" ? Theme.warn : Theme.strong
            }
            Column {
                id: body
                x: 108
                y: 14
                width: parent.width - 108 - 16 - (parent.narrowRow ? 36 : 84)
                spacing: 3
                Row {
                    spacing: 6
                    width: parent.width
                    Dot { visible: !!(it && it.live); tone: "accent"; pulse: true; anchors.verticalCenter: parent.verticalCenter }
                    Txt { width: parent.width - (it && it.live ? 14 : 0); text: it ? it.title : ""; lines: 1; font.weight: Font.Medium; font.strikeout: !!(it && it.done) }
                }
                Row {
                    visible: !!(it && (it.sub || it.delayedMin))
                    spacing: 8
                    MonoLabel { visible: !!(it && it.delayedMin); text: it ? "+" + it.delayedMin + " min" : ""; color: Theme.warn; anchors.verticalCenter: parent.verticalCenter }
                    Txt { text: it ? (it.sub || "") : ""; width: body.width - (it && it.delayedMin ? 70 : 0); lines: 1; color: Theme.text2; font.pixelSize: Theme.tXs + 1; anchors.verticalCenter: parent.verticalCenter }
                }
            }
            MouseArea { x: 0; width: parent.width - 70; height: parent.height; onClicked: Store.go(it.href) }
            Check {
                visible: !!(it && it.kind === "reminder")
                anchors.right: parent.right
                anchors.rightMargin: 18
                anchors.verticalCenter: parent.verticalCenter
                on: !!(it && it.done)
                onClicked: { var r = Store.reminders_[it.id]; if (r) Store.toggleReminder(r); }
            }
            MonoLabel {
                visible: !!(it && it.kind !== "reminder") && !parent.narrowRow
                anchors.right: parent.right
                anchors.rightMargin: 18
                anchors.verticalCenter: parent.verticalCenter
                text: it && it.kind === "event" ? "Event" : "Cue"
            }
        }
    }
}
