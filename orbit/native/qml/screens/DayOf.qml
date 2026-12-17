import QtQuick
import QtQuick.Layouts
import Orbit
import "../js/derive.js" as D
import "../js/time.js" as T

// Day-of mode: full screen Now / Next with big actions (client/src/screens/DayOf.svelte).
Rectangle {
    id: s
    property string eventId
    color: Theme.bg
    property double now: Date.now()
    Timer { interval: 1000; running: true; repeat: true; onTriggered: s.now = Date.now() }

    readonly property var ev: Store.events_[eventId]
    readonly property var items: Store.runsheet.filter(function (r) { return r.eventId === s.eventId; })
    readonly property var fx: D.dayOfFocus(items, now)
    readonly property var vendors: ev ? ev.vendorIds.map(function (v) { return Store.vendors_[v]; }).filter(Boolean) : []
    readonly property int doneCount: items.filter(function (i) { return i.done; }).length
    readonly property double curEnd: fx.current ? D.runAt(fx.current) + (fx.current.durationMin || 0) * 60000 : 0
    readonly property double nextIn: fx.next ? D.runAt(fx.next) - now : 0
    property bool vendorPick: false

    function markDone() {
        if (fx.current) Store.patchRun(fx.current, { done: true });
        else if (fx.next) Store.patchRun(fx.next, { done: true });
    }
    /** The whole remaining schedule slips by 10 minutes. */
    function delay() {
        var targets = [fx.next].concat(fx.remaining).filter(Boolean);
        targets.forEach(function (it) { Store.patchRun(it, { delayedMin: (it.delayedMin || 0) + 10 }); });
        Store.toast("warn", "Schedule pushed by 10 min (" + targets.length + " items)");
    }
    function vendorLate(name) {
        vendorPick = false;
        Store.ask(name + " is late for " + (ev ? ev.title : "the event") + ", draft a WhatsApp asking for their ETA and a backup plan");
    }

    RowLayout {
        id: head
        x: 20; y: 14
        width: parent.width - 40
        spacing: 12
        Btn { kind: "ghost"; icon: "x"; iconSize: 24; onClicked: Store.back("/events/" + s.eventId) }
        Pill { text: "Day-of"; tone: "success"; dot: true; pulse: true }
        Txt { Layout.fillWidth: true; text: s.ev ? s.ev.title : "Event"; lines: 1; font.weight: Font.DemiBold; font.pixelSize: Theme.tMd }
        ConnPill { }
        Txt { text: T.fmtTime(s.now); font.pixelSize: Theme.tLg; font.weight: Font.DemiBold }
    }

    Empty { visible: !s.items.length; anchors.centerIn: parent; width: 400; bare: true; text: "No run-sheet for this event yet." }

    Row {
        visible: s.items.length > 0
        anchors.top: head.bottom
        anchors.topMargin: 14
        anchors.bottom: parent.bottom
        anchors.bottomMargin: 20
        x: 20
        width: parent.width - 40
        spacing: 16

        Column {
            id: stage
            width: parent.width * 0.62
            height: parent.height
            spacing: 14
            Card {
                width: parent.width
                height: parent.height - nextCard.height - actions.height - 28 - (s.vendorPick ? 0 : 0)
                color: Theme.surface
                Column {
                    x: 24; y: 22
                    width: parent.width - 48
                    spacing: 8
                    Txt { text: "NOW"; color: Theme.success; font.pixelSize: Theme.tXs; font.weight: Font.Bold; font.letterSpacing: 1.5 }
                    Txt { width: parent.width; text: s.fx.current ? s.fx.current.title : "Waiting to start"; lines: 3; font.pixelSize: 38; font.weight: Font.DemiBold; color: s.fx.current ? Theme.text : Theme.text3; lineHeight: 1.05 }
                    Txt { visible: !!(s.fx.current && s.fx.current.owner); text: s.fx.current ? (s.fx.current.owner || "") : ""; color: Theme.text2; font.pixelSize: Theme.tMd }
                    Txt {
                        visible: !!(s.fx.current && s.fx.current.durationMin)
                        readonly property double remain: s.curEnd - s.now
                        text: remain < 0 ? "Over by " + T.countdown(-remain) : T.countdown(remain) + " left"
                        color: remain < 0 ? Theme.urgent : Theme.text2
                        font.pixelSize: Theme.t2xl
                        font.weight: Font.DemiBold
                    }
                }
            }
            Card {
                id: nextCard
                width: parent.width
                height: 104
                RowLayout {
                    anchors.fill: parent
                    anchors.margins: 20
                    spacing: 12
                    Column {
                        Layout.fillWidth: true
                        spacing: 4
                        Txt { text: "NEXT"; color: Theme.text3; font.pixelSize: Theme.tXs; font.weight: Font.Bold; font.letterSpacing: 1.5 }
                        Txt { width: parent.width; text: s.fx.next ? s.fx.next.title : "That’s the last item 🎉"; lines: 1; font.pixelSize: Theme.tLg; font.weight: Font.DemiBold; color: s.fx.next ? Theme.text : Theme.text3 }
                        Txt {
                            visible: !!s.fx.next
                            width: parent.width; lines: 1
                            text: s.fx.next ? T.fmtTime(D.runAt(s.fx.next)) + (s.fx.next.owner ? " · " + s.fx.next.owner : "") + (s.fx.next.delayedMin ? " · +" + s.fx.next.delayedMin + " min" : "") : ""
                            color: Theme.text2; font.pixelSize: Theme.tSm
                        }
                    }
                    Txt {
                        visible: !!s.fx.next
                        text: (s.nextIn < 0 ? "-" : "") + T.countdown(Math.abs(s.nextIn))
                        font.pixelSize: Theme.t2xl
                        font.weight: Font.DemiBold
                        color: s.nextIn < 0 ? Theme.urgent : s.nextIn < 300000 ? Theme.warn : Theme.text
                    }
                }
            }
            Row {
                id: actions
                width: parent.width
                height: 84
                spacing: 12
                Repeater {
                    model: [
                        { icon: "check", label: "Mark done", primary: true, enabled: !!(s.fx.current || s.fx.next), fn: "done" },
                        { icon: "delay", label: "+10 min delay", primary: false, enabled: !!s.fx.next, fn: "delay" },
                        { icon: "alert", label: "Vendor late", primary: false, enabled: true, fn: "vendor" }
                    ]
                    Rectangle {
                        required property var modelData
                        width: (actions.width - 24) / 3
                        height: actions.height
                        radius: Theme.r
                        enabled: modelData.enabled
                        opacity: enabled ? 1 : 0.45
                        color: modelData.primary ? Theme.accent : Theme.surface2
                        border.width: modelData.primary ? 0 : 1
                        border.color: Theme.line
                        Column {
                            anchors.centerIn: parent
                            spacing: 6
                            Icon { name: modelData.icon; size: 26; stroke: modelData.icon === "check" ? 2.4 : 1.75; color: modelData.primary ? Theme.accentInk : Theme.text; anchors.horizontalCenter: parent.horizontalCenter }
                            Txt { text: modelData.label; font.weight: Font.DemiBold; font.pixelSize: Theme.tSm; color: modelData.primary ? Theme.accentInk : Theme.text; anchors.horizontalCenter: parent.horizontalCenter }
                        }
                        Press { onClicked: modelData.fn === "done" ? s.markDone() : modelData.fn === "delay" ? s.delay() : (s.vendorPick = !s.vendorPick) }
                    }
                }
            }
        }

        Card {
            width: parent.width - stage.width - 16
            height: parent.height
            Column {
                x: 18; y: 18
                width: parent.width - 36
                spacing: 10
                RowLayout {
                    width: parent.width
                    Txt { Layout.fillWidth: true; text: s.vendorPick ? "WHO IS LATE?" : "LATER"; color: Theme.text3; font.pixelSize: Theme.tXs; font.weight: Font.Bold; font.letterSpacing: 1.5 }
                    Txt { text: s.doneCount + "/" + s.items.length + " done"; color: Theme.text3; font.pixelSize: Theme.tXs }
                }
                Flow {
                    visible: s.vendorPick
                    width: parent.width
                    spacing: 8
                    Repeater { model: s.vendors; Chip { required property var modelData; text: modelData.name; onClicked: s.vendorLate(modelData.name) } }
                    Txt { visible: !s.vendors.length; text: "No vendors on this event."; color: Theme.text3 }
                }
                Repeater {
                    model: s.vendorPick ? [] : s.fx.remaining
                    RowLayout {
                        required property var modelData
                        width: parent.width
                        spacing: 10
                        Txt { Layout.preferredWidth: 64; text: T.fmtTime(D.runAt(modelData)); color: Theme.text3; font.pixelSize: Theme.tSm }
                        Txt { Layout.fillWidth: true; text: modelData.title; lines: 1; font.pixelSize: Theme.tSm }
                        Txt { visible: !!modelData.delayedMin; text: "+" + modelData.delayedMin; color: Theme.warn; font.pixelSize: Theme.tXs; font.weight: Font.DemiBold }
                    }
                }
                Txt { visible: !s.vendorPick && !s.fx.remaining.length; text: "Nothing after the next item."; color: Theme.text3; font.pixelSize: Theme.tSm }
            }
        }
    }
}
