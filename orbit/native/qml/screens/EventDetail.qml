import QtQuick
import QtQuick.Layouts
import Orbit
import "../js/derive.js" as D
import "../js/labels.js" as L
import "../js/time.js" as T

// One event: facts, open issues, notes, run-sheet, vendors, recent messages.
Screen {
    id: s
    property string eventId
    gap: Theme.s5
    readonly property var ev: Store.events_[eventId]
    readonly property var vendors: ev ? ev.vendorIds.map(function (v) { return Store.vendors_[v]; }).filter(Boolean) : []
    readonly property var run: Store.runsheet.filter(function (r) { return r.eventId === s.eventId; }).sort(function (a, b) { return D.runAt(a) - D.runAt(b); })
    readonly property bool isToday: ev ? ev.status === "live" || T.dayKey(ev.startsAt) === T.dayKey(Store.now) : false
    readonly property var msgs: Store.inbox.filter(function (m) { return m.eventId === s.eventId; }).slice(0, 5)
    readonly property bool twoCol: innerWidth >= 700
    function statusTone(st) { return st === "live" ? "accent" : st === "confirmed" ? "strong" : (L.STATUS_TONE[st] || ""); }

    BackHead { title: s.ev ? s.ev.title : "Event"; sub: s.ev ? s.ev.client : ""; fallback: "/events" }
    Empty { visible: !s.ev; bare: true; text: "This event doesn’t exist anymore." }

    Flow {
        visible: !!s.ev
        width: parent.width
        spacing: 10
        Item { width: stPill.width; height: 44; Pill { id: stPill; text: s.ev ? s.ev.status : ""; tone: s.ev ? s.statusTone(s.ev.status) : ""; dot: !!s.ev && s.ev.status === "live"; pulse: true; anchors.verticalCenter: parent.verticalCenter } }
        Btn { visible: s.isToday; kind: "primary"; icon: "play"; iconSize: 16; text: "Open day-of mode"; onClicked: Store.go("/events/" + s.ev.id + "/live") }
        Btn { icon: "spark"; iconSize: 16; text: "Ask Orbit"; onClicked: Store.ask("What’s the status of " + s.ev.title + "? Anything blocked?") }
    }

    Card {
        visible: !!s.ev
        width: parent.width
        implicitHeight: facts.implicitHeight + 40
        Grid {
            id: facts
            x: 20; y: 20
            width: parent.width - 40
            columns: width >= 600 ? 4 : 2
            columnSpacing: 18
            rowSpacing: 18
            Repeater {
                model: s.ev ? [
                    { label: "When", main: T.fmtLongDate(s.ev.startsAt), sub: T.fmtTime(s.ev.startsAt) + (s.ev.endsAt ? " – " + T.fmtTime(s.ev.endsAt) : "") },
                    { label: "Venue", main: s.ev.venue || "—", sub: "" },
                    { label: "Client", main: s.ev.client, sub: "" },
                    { label: "Budget", main: D.money(s.ev.budget, s.ev.currency), sub: "" }
                ] : []
                Column {
                    required property var modelData
                    width: (facts.width - facts.columnSpacing * (facts.columns - 1)) / facts.columns
                    spacing: 5
                    MonoLabel { text: modelData.label }
                    Txt { width: parent.width; text: modelData.main; font.weight: Font.Medium; font.pixelSize: Theme.tSm + 1; lines: 2 }
                    Txt { visible: modelData.sub !== ""; width: parent.width; text: modelData.sub; color: Theme.text2; font.pixelSize: Theme.tSm; lines: 1 }
                }
            }
        }
    }

    Column {
        visible: !!s.ev && s.ev.issues.length > 0
        width: parent.width
        spacing: 10
        SectionHead { title: "Open issues" }
        Repeater {
            model: s.ev ? s.ev.issues : []
            Rectangle {
                required property var modelData
                width: s.innerWidth
                height: Math.max(52, issueTxt.implicitHeight + 20)
                radius: Math.min(height / 2, Theme.rLg)
                color: Theme.warnSoft
                RowLayout {
                    anchors.fill: parent
                    anchors.leftMargin: 20
                    anchors.rightMargin: 8
                    spacing: 12
                    Dot { tone: "warn" }
                    Txt { id: issueTxt; Layout.fillWidth: true; text: modelData; lines: 2; font.pixelSize: Theme.tSm + 1 }
                    Btn { small: true; text: "Resolve with Orbit"; onClicked: Store.ask("Help me resolve this for " + s.ev.title + ": " + modelData) }
                }
            }
        }
    }

    Column {
        visible: !!s.ev && !!s.ev.notes
        width: parent.width
        spacing: 10
        SectionHead { title: "Notes" }
        Card {
            width: parent.width
            implicitHeight: notesTxt.implicitHeight + 32
            Txt { id: notesTxt; x: 20; y: 16; width: parent.width - 40; text: s.ev ? (s.ev.notes || "") : ""; color: Theme.text2; lineHeight: 1.15 }
        }
    }

    Flow {
        visible: !!s.ev
        width: parent.width
        spacing: 20
        Column {
            width: s.twoCol ? (s.innerWidth - 20) / 2 : s.innerWidth
            spacing: 10
            SectionHead { title: "Run of show"; extra: s.run.filter(function (r) { return r.done; }).length + "/" + s.run.length + " done" }
            Card {
                visible: s.run.length > 0
                width: parent.width
                implicitHeight: rs.implicitHeight
                Column {
                    id: rs
                    width: parent.width
                    Repeater {
                        model: s.run
                        Row1 {
                            required property var modelData
                            required property int index
                            last: index === s.run.length - 1
                            tappable: false
                            Column {
                                Layout.alignment: Qt.AlignTop
                                Layout.preferredWidth: 64
                                Layout.topMargin: 3
                                spacing: 3
                                MonoLabel { text: T.fmtTime(D.runAt(modelData)); color: modelData.done ? Theme.text3 : Theme.accent }
                                MonoLabel { visible: !!modelData.delayedMin; text: "+" + modelData.delayedMin + " min"; color: Theme.warn }
                            }
                            Column {
                                Layout.fillWidth: true
                                opacity: modelData.done ? 0.55 : 1
                                Txt { width: parent.width; text: modelData.title; lines: 2; font.weight: Font.Medium; font.strikeout: modelData.done }
                                Txt { visible: !!modelData.owner; width: parent.width; text: modelData.owner || ""; lines: 1; color: Theme.text2; font.pixelSize: Theme.tSm }
                            }
                            Check { on: modelData.done; onClicked: Store.patchRun(modelData, { done: !modelData.done }) }
                        }
                    }
                }
            }
            Empty {
                visible: !s.run.length
                text: "No run of show yet."
                Btn { small: true; text: "Draft one with Orbit"; anchors.horizontalCenter: parent.horizontalCenter; onClicked: Store.ask("Draft a run-sheet for " + s.ev.title) }
            }
        }
        Column {
            width: s.twoCol ? (s.innerWidth - 20) / 2 : s.innerWidth
            spacing: 10
            SectionHead { title: "Vendors"; extra: String(s.vendors.length) }
            Card {
                visible: s.vendors.length > 0
                width: parent.width
                implicitHeight: vl.implicitHeight
                Column {
                    id: vl
                    width: parent.width
                    Repeater {
                        model: s.vendors
                        Row1 {
                            required property var modelData
                            required property int index
                            last: index === s.vendors.length - 1
                            tappable: false
                            Column {
                                Layout.fillWidth: true
                                Txt { width: parent.width; text: modelData.name; lines: 1; font.weight: Font.Medium }
                                Txt {
                                    width: parent.width
                                    text: modelData.category + (modelData.rating ? " · rated " + modelData.rating + "/5" : "") + (modelData.notes ? " · " + modelData.notes : "")
                                    lines: 1; color: Theme.text2; font.pixelSize: Theme.tSm
                                }
                            }
                            Btn {
                                visible: !!modelData.phone
                                icon: "whatsapp"; iconSize: 18
                                onClicked: Store.ask("Draft a WhatsApp to " + modelData.name + " about " + s.ev.title)
                            }
                        }
                    }
                }
            }
            Empty { visible: !s.vendors.length; text: "No vendors attached." }
            SectionHead { visible: s.msgs.length > 0; title: "Recent messages" }
            Card {
                visible: s.msgs.length > 0
                width: parent.width
                implicitHeight: ml.implicitHeight
                Column {
                    id: ml
                    width: parent.width
                    Repeater {
                        model: s.msgs
                        Row1 {
                            required property var modelData
                            required property int index
                            last: index === s.msgs.length - 1
                            onClicked: Store.go("/inbox/" + encodeURIComponent(modelData.threadKey))
                            Column {
                                Layout.fillWidth: true
                                Txt { width: parent.width; text: modelData.from; lines: 1; font.weight: Font.Medium }
                                Txt { width: parent.width; text: modelData.body; lines: 1; color: Theme.text2; font.pixelSize: Theme.tSm }
                            }
                            Icon { name: "chevron"; size: 16; color: Theme.text3 }
                        }
                    }
                }
            }
        }
    }
}
