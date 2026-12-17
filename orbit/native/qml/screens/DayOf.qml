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

    // wide: the stage (now / next / actions) beside "later"; narrow: one scrolling column
    readonly property bool wide: width >= 760 && width > height
    readonly property int pad: width >= 640 ? 24 : 16

    RowLayout {
        id: head
        x: s.pad; y: 12
        width: parent.width - 2 * s.pad
        spacing: 10
        Btn { kind: "ghost"; icon: "x"; iconSize: 22; onClicked: Store.back("/events/" + s.eventId) }
        Pill { text: "Day-of"; tone: "accent"; dot: true; pulse: true }
        Txt { Layout.fillWidth: true; text: s.ev ? s.ev.title : "Event"; lines: 1; font.weight: Font.Medium; font.pixelSize: Theme.tMd }
        ConnPill { visible: Store.conn !== "live" }
        Txt { text: T.fmtClock(s.now); font.pixelSize: Theme.tLg + 2; font.weight: Font.Medium; font.letterSpacing: -0.6 }
        MonoLabel { text: T.fmtAmPm(s.now); Layout.alignment: Qt.AlignBaseline }
    }

    Empty { visible: !s.items.length; anchors.centerIn: parent; width: Math.min(400, parent.width - 40); bare: true; text: "No run of show for this event yet." }

    // ── the pieces (laid out below for wide or narrow) ──
    Component {
        id: nowCard
        Card {
            id: nowC
            readonly property real remain: s.curEnd - s.now
            readonly property real frac: s.fx.current && s.fx.current.durationMin ? Math.max(0, Math.min(1, 1 - remain / (s.fx.current.durationMin * 60000))) : 0
            implicitHeight: nc.implicitHeight + 48
            Column {
                id: nc
                x: 24; y: 24
                width: parent.width - 48
                spacing: 10
                Row {
                    spacing: 8
                    Dot { tone: "accent"; pulse: !!s.fx.current; anchors.verticalCenter: parent.verticalCenter }
                    MonoLabel { text: "Now"; color: Theme.accent; font.pixelSize: 12; anchors.verticalCenter: parent.verticalCenter }
                }
                Txt { width: parent.width; text: s.fx.current ? s.fx.current.title : "Waiting to start"; lines: 3; font.pixelSize: s.width < 520 ? 30 : 38; font.weight: Font.Medium; font.letterSpacing: -1.2; color: s.fx.current ? Theme.text : Theme.text3; lineHeight: 1.05 }
                Txt { visible: !!(s.fx.current && s.fx.current.owner); text: s.fx.current ? (s.fx.current.owner || "") : ""; color: Theme.text2; font.pixelSize: Theme.tMd }
                Item { width: 1; height: 4 }
                // the cue as a monoline; the dot is how far through it we are
                Item {
                    visible: !!(s.fx.current && s.fx.current.durationMin)
                    width: parent.width
                    height: 14
                    Rectangle { y: 5; width: parent.width; height: 4; radius: 2; color: Theme.surface3 }
                    Rectangle { y: 5; width: Math.max(4, parent.width * nowC.frac); height: 4; radius: 2; color: nowC.remain < 0 ? Theme.urgent : Theme.strong }
                    Rectangle { x: Math.max(0, parent.width * nowC.frac - 7); y: 0; width: 14; height: 14; radius: 7; color: nowC.remain < 0 ? Theme.urgent : Theme.accent }
                }
                Row {
                    visible: !!(s.fx.current && s.fx.current.durationMin)
                    spacing: 10
                    Txt {
                        id: cd
                        text: nowC.remain < 0 ? T.countdown(-nowC.remain) : T.countdown(nowC.remain)
                        color: nowC.remain < 0 ? Theme.urgent : Theme.text
                        font.family: Theme.mono
                        font.pixelSize: s.width < 520 ? 28 : 34
                    }
                    MonoLabel { text: nowC.remain < 0 ? "Over" : "Left"; color: nowC.remain < 0 ? Theme.urgent : Theme.text3; anchors.baseline: cd.baseline }
                }
            }
        }
    }
    Component {
        id: nextCard
        Card {
            implicitHeight: Math.max(96, nx.implicitHeight + 40)
            RowLayout {
                id: nx
                x: 24
                width: parent.width - 48
                anchors.verticalCenter: parent.verticalCenter
                spacing: 12
                Column {
                    Layout.fillWidth: true
                    spacing: 5
                    MonoLabel { text: "Next" }
                    Txt { width: parent.width; text: s.fx.next ? s.fx.next.title : "That was the last item."; lines: 2; font.pixelSize: Theme.tLg; font.weight: Font.Medium; color: s.fx.next ? Theme.text : Theme.text3 }
                    Row {
                        visible: !!s.fx.next
                        width: parent.width
                        spacing: 8
                        MonoLabel { text: s.fx.next ? T.fmtTime(D.runAt(s.fx.next)) : ""; color: Theme.accent; anchors.verticalCenter: parent.verticalCenter }
                        MonoLabel { visible: !!(s.fx.next && s.fx.next.delayedMin); text: s.fx.next ? "+" + s.fx.next.delayedMin + " min" : ""; color: Theme.warn; anchors.verticalCenter: parent.verticalCenter }
                        Txt { text: s.fx.next && s.fx.next.owner ? s.fx.next.owner : ""; color: Theme.text2; font.pixelSize: Theme.tSm; lines: 1; anchors.verticalCenter: parent.verticalCenter }
                    }
                }
                Txt {
                    visible: !!s.fx.next
                    text: (s.nextIn < 0 ? "−" : "") + T.countdown(Math.abs(s.nextIn))
                    font.family: Theme.mono
                    font.pixelSize: s.width < 520 ? 24 : 30
                    color: s.nextIn < 0 ? Theme.urgent : s.nextIn < 300000 ? Theme.warn : Theme.text
                }
            }
        }
    }
    Component {
        id: actionsRow
        Row {
            id: actions
            height: 60
            spacing: 10
            Repeater {
                model: [
                    { icon: "check", label: "Mark done", primary: true, enabled: !!(s.fx.current || s.fx.next), fn: "done" },
                    { icon: "delay", label: "+10 min", primary: false, enabled: !!s.fx.next, fn: "delay" },
                    { icon: "alert", label: s.vendorPick ? "Close" : "Vendor late", primary: false, enabled: true, fn: "vendor" }
                ]
                Rectangle {
                    required property var modelData
                    required property int index
                    width: index === 0 ? (actions.width - 20) * 0.4 : (actions.width - 20) * 0.3
                    height: actions.height
                    radius: height / 2
                    enabled: modelData.enabled
                    opacity: enabled ? 1 : 0.4
                    color: modelData.primary ? Theme.strong : (modelData.fn === "vendor" && s.vendorPick ? Theme.strongSoft : Theme.surface)
                    border.width: modelData.primary ? 0 : 1
                    border.color: Theme.line2
                    Row {
                        anchors.centerIn: parent
                        spacing: 9
                        Icon { name: modelData.icon; size: 20; stroke: modelData.icon === "check" ? 2.4 : 2; color: modelData.primary ? Theme.strongInk : Theme.text; anchors.verticalCenter: parent.verticalCenter }
                        Txt { text: modelData.label; font.weight: Font.Medium; font.pixelSize: Theme.tBase; color: modelData.primary ? Theme.strongInk : Theme.text; anchors.verticalCenter: parent.verticalCenter }
                    }
                    Press { onClicked: modelData.fn === "done" ? s.markDone() : modelData.fn === "delay" ? s.delay() : (s.vendorPick = !s.vendorPick) }
                }
            }
        }
    }
    Component {
        id: laterCard
        Card {
            implicitHeight: lc.implicitHeight + 40
            Column {
                id: lc
                x: 20; y: 20
                width: parent.width - 40
                spacing: 12
                RowLayout {
                    width: parent.width
                    MonoLabel { Layout.fillWidth: true; text: s.vendorPick ? "Who is late?" : "Later"; color: s.vendorPick ? Theme.warn : Theme.text3 }
                    MonoLabel { text: s.doneCount + "/" + s.items.length + " done" }
                }
                Flow {
                    visible: s.vendorPick
                    width: parent.width
                    spacing: 8
                    Repeater { model: s.vendors; Chip { required property var modelData; text: modelData.name; onClicked: s.vendorLate(modelData.name) } }
                    Txt { visible: !s.vendors.length; text: "No vendors on this event."; color: Theme.text2 }
                }
                Repeater {
                    model: s.vendorPick ? [] : s.fx.remaining
                    RowLayout {
                        required property var modelData
                        width: lc.width
                        spacing: 12
                        MonoLabel { Layout.preferredWidth: 64; text: T.fmtTime(D.runAt(modelData)); color: Theme.text2 }
                        Rectangle { width: 5; height: 5; radius: 2.5; color: Theme.line2 }
                        Txt { Layout.fillWidth: true; text: modelData.title; lines: 1; font.pixelSize: Theme.tSm + 1 }
                        MonoLabel { visible: !!modelData.delayedMin; text: "+" + modelData.delayedMin; color: Theme.warn }
                    }
                }
                Txt { visible: !s.vendorPick && !s.fx.remaining.length; text: "Nothing after the next item."; color: Theme.text2; font.pixelSize: Theme.tSm + 1 }
            }
        }
    }

    // ── wide: stage on the left, later on the right ──
    Row {
        visible: s.items.length > 0 && s.wide
        anchors.top: head.bottom
        anchors.topMargin: 12
        anchors.bottom: parent.bottom
        anchors.bottomMargin: 20
        x: s.pad
        width: parent.width - 2 * s.pad
        spacing: 16
        Column {
            id: stage
            width: parent.width * 0.62
            height: parent.height
            spacing: 12
            Loader {
                width: parent.width
                height: parent.height - nextL.height - actL.height - 24
                active: s.wide
                sourceComponent: nowCard
            }
            Loader { id: nextL; width: parent.width; active: s.wide; sourceComponent: nextCard }
            Loader { id: actL; width: parent.width; height: 60; active: s.wide; sourceComponent: actionsRow }
        }
        Loader {
            width: parent.width - stage.width - 16
            height: parent.height
            active: s.wide
            sourceComponent: laterCard
        }
    }

    // ── narrow: one column — now, next, actions, then later ──
    Flickable {
        visible: s.items.length > 0 && !s.wide
        anchors.top: head.bottom
        anchors.topMargin: 12
        anchors.bottom: parent.bottom
        width: parent.width
        contentHeight: narrowCol.implicitHeight + 24
        clip: true
        boundsBehavior: Flickable.StopAtBounds
        Column {
            id: narrowCol
            x: s.pad
            width: s.width - 2 * s.pad
            spacing: 12
            Loader { id: n1; width: parent.width; active: !s.wide; sourceComponent: nowCard }
            Loader { id: n2; width: parent.width; active: !s.wide; sourceComponent: nextCard }
            Loader { id: n3; width: parent.width; height: 60; active: !s.wide; sourceComponent: actionsRow }
            Loader { id: n4; width: parent.width; active: !s.wide; sourceComponent: laterCard }
        }
    }
}
