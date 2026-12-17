import QtQuick
import QtQuick.Layouts
import Orbit
import "../js/time.js" as T

// Conference room display: free / in use / starting soon, the meeting on now with a countdown,
// today's bookings, and book-now / extend / end. Meetings are hub events whose venue is the room.
// The status panel is flat brand colour: violet when free, electric blue in use, amber when a
// meeting is about to start. Landscape: panel left, schedule right; portrait / narrow: panel on top.
Item {
    id: rm
    function back() { if (setup) { setup = false; return true; } return false; }
    property string room: Native.load("room") || "Boardroom"
    property bool setup: false
    property double now: Date.now()
    Timer { interval: 1000; running: rm.visible; repeat: true; onTriggered: rm.now = Date.now() }

    function endOf(e) { return e.endsAt ? Date.parse(e.endsAt) : Date.parse(e.startsAt) + 3600000; }
    readonly property var today: Store.events.filter(function (e) {
        return e.status !== "cancelled" && (e.venue || "").toLowerCase().indexOf(rm.room.toLowerCase()) >= 0
            && T.dayKey(e.startsAt) === T.dayKey(rm.now);
    }).sort(function (a, b) { return Date.parse(a.startsAt) - Date.parse(b.startsAt); })
    readonly property var current: today.filter(function (e) { return e.status !== "done" && Date.parse(e.startsAt) <= rm.now && endOf(e) > rm.now; })[0]
    readonly property var upcoming: today.filter(function (e) { return e.status !== "done" && Date.parse(e.startsAt) > rm.now; })
    readonly property var nextM: upcoming[0]
    readonly property bool soon: !current && !!nextM && Date.parse(nextM.startsAt) - now < 10 * 60000
    readonly property string st: current ? "busy" : soon ? "soon" : "free"
    readonly property color stateColor: st === "busy" ? Theme.accent : st === "soon" ? Theme.warn : Theme.violet
    // ink on the panel: warm on violet / amber (day), white on blue, night ink on the bright night amber
    readonly property color stateInk: st === "busy" ? Theme.accentInk : st === "soon" && Theme.dark ? Theme.ink : Theme.warm
    readonly property bool wide: width >= 640 && width > height * 1.15
    readonly property double freeUntil: nextM ? Date.parse(nextM.startsAt) : 0

    function book(min) {
        var start = new Date(rm.now);
        var end = new Date(rm.now + min * 60000);
        if (freeUntil && end.getTime() > freeUntil) end = new Date(freeUntil);
        Store.api("POST", "/events", { title: "Meeting · " + (Store.me ? Store.me.user.name : "walk-in"), client: Store.me ? Store.me.user.name : "", venue: rm.room,
                                       startsAt: start.toISOString(), endsAt: end.toISOString(), status: "live", vendorIds: [], issues: [] })
            .then(function (e) { if (e && e.id) Store.put("events", e); Store.toast("success", rm.room + " booked until " + T.fmtTime(end)); },
                  function (e) { Store.toast("urgent", e.message); });
    }
    function extend(min) {
        var e = current;
        if (!e) return;
        var end = new Date(endOf(e) + min * 60000);
        Store.optimistic("events", e.id, { endsAt: end.toISOString() }, function () { return Store.api("PATCH", "/events/" + e.id, { endsAt: end.toISOString() }); }, "Could not extend");
    }
    function endNow() {
        var e = current;
        if (!e) return;
        var p = { endsAt: new Date(rm.now).toISOString(), status: "done" };
        Store.optimistic("events", e.id, p, function () { return Store.api("PATCH", "/events/" + e.id, p); }, "Could not end the meeting");
    }

    // ── status panel ──
    Rectangle {
        id: panel
        width: rm.wide ? parent.width * 0.56 : parent.width
        height: rm.wide ? parent.height : Math.max(250, Math.min(parent.height * 0.56, statusCol.implicitHeight + actions.height + 96))
        color: rm.stateColor
        Behavior on color { ColorAnimation { duration: Theme.slow } }
        readonly property int pad: width >= 520 ? 40 : 24
        Column {
            id: statusCol
            x: panel.pad; y: panel.pad - 6
            width: parent.width - 2 * panel.pad
            spacing: 8
            Row {
                spacing: 10
                Rectangle { width: 8; height: 8; radius: 4; color: rm.st === "busy" ? rm.stateInk : Theme.blue; anchors.verticalCenter: parent.verticalCenter
                    SequentialAnimation on scale { running: rm.st !== "free" && rm.visible; loops: Animation.Infinite; NumberAnimation { to: 1.4; duration: 700; easing.type: Easing.OutQuad } NumberAnimation { to: 1; duration: 900; easing.type: Easing.OutBounce } } }
                MonoLabel { text: rm.room; color: rm.stateInk; opacity: 0.85; font.pixelSize: 12; anchors.verticalCenter: parent.verticalCenter }
            }
            Item { width: 1; height: panel.width >= 520 ? 14 : 4 }
            Txt {
                width: parent.width
                text: rm.st === "busy" ? "In use" : rm.st === "soon" ? "Starting soon" : "Available"
                color: rm.stateInk
                font.pixelSize: panel.width >= 520 ? 64 : 48; font.weight: Font.Medium; font.letterSpacing: panel.width >= 520 ? -2.4 : -1.6
                lines: 1
            }
            Txt {
                width: parent.width
                color: rm.stateInk
                opacity: 0.85
                font.pixelSize: Theme.tLg
                lines: 2
                text: rm.current ? rm.current.title
                     : rm.nextM ? (rm.soon ? rm.nextM.title + " at " + T.fmtTime(rm.nextM.startsAt) : "Free until " + T.fmtTime(rm.freeUntil))
                     : "Free for the rest of the day"
            }
            Item { width: 1; height: 10; visible: !!rm.current }
            Row {
                visible: !!rm.current
                spacing: 12
                Txt { id: left; text: rm.current ? T.countdown(rm.endOf(rm.current) - rm.now) : ""; color: rm.stateInk; font.family: Theme.mono; font.pixelSize: panel.width >= 520 ? 44 : 34 }
                MonoLabel { text: "Left"; color: rm.stateInk; opacity: 0.75; anchors.baseline: left.baseline }
            }
            MonoLabel {
                visible: !!rm.current
                width: parent.width
                text: rm.current ? T.fmtTime(rm.current.startsAt) + " – " + T.fmtTime(rm.endOf(rm.current)) + (rm.current.client ? " · " + rm.current.client : "") : ""
                color: rm.stateInk; opacity: 0.75
            }
        }
        Flow {
            id: actions
            anchors.left: parent.left
            anchors.leftMargin: panel.pad
            anchors.right: parent.right
            anchors.rightMargin: panel.pad
            anchors.bottom: parent.bottom
            anchors.bottomMargin: panel.pad - 8
            spacing: 10
            Repeater {
                model: rm.current ? [{ t: "+15 min", f: "ext15" }, { t: "+30 min", f: "ext30" }, { t: "End now", f: "end" }]
                                  : [{ t: "Book 15 min", f: "b15" }, { t: "30 min", f: "b30" }, { t: "1 hour", f: "b60" }]
                // capsules in the panel's ink: the first is filled, the rest are outlined
                Rectangle {
                    required property var modelData
                    required property int index
                    height: 56
                    width: bt.implicitWidth + 44
                    radius: height / 2
                    color: index === 0 ? rm.stateInk : "transparent"
                    border.width: index === 0 ? 0 : 1.5
                    border.color: rm.stateInk
                    opacity: (modelData.f.indexOf("b") === 0 && rm.st === "soon" && modelData.f !== "b15") ? 0.4 : 1
                    Txt { id: bt; anchors.centerIn: parent; text: modelData.t; color: index === 0 ? rm.stateColor : rm.stateInk; font.pixelSize: Theme.tMd; font.weight: Font.Medium }
                    Press {
                        onClicked: {
                            switch (modelData.f) {
                            case "b15": rm.book(15); break;
                            case "b30": rm.book(30); break;
                            case "b60": rm.book(60); break;
                            case "ext15": rm.extend(15); break;
                            case "ext30": rm.extend(30); break;
                            case "end": rm.endNow(); break;
                            }
                        }
                    }
                }
            }
        }
    }

    // ── schedule panel ──
    Flickable {
        x: rm.wide ? panel.width : 0
        y: rm.wide ? 0 : panel.height
        width: parent.width - x
        height: parent.height - y
        clip: true
        contentHeight: sched.implicitHeight + 48
        boundsBehavior: Flickable.StopAtBounds
        Column {
            id: sched
            readonly property int pad: parent.width >= 520 ? 28 : 20
            x: pad; y: rm.wide ? 26 : 20
            width: parent.width - 2 * pad
            spacing: 14
            RowLayout {
                width: parent.width
                Column {
                    Layout.fillWidth: true
                    spacing: 4
                    Row {
                        spacing: 8
                        Txt { id: clk; text: T.fmtClock(rm.now); font.pixelSize: Theme.t2xl; font.weight: Font.Medium; font.letterSpacing: -1.2 }
                        MonoLabel { text: T.fmtAmPm(rm.now); anchors.baseline: clk.baseline }
                    }
                    MonoLabel { text: T.fmtLongDate(rm.now); color: Theme.text2 }
                }
                Btn { Layout.alignment: Qt.AlignTop; kind: "ghost"; icon: "settings"; onClicked: { rm.setup = true; roomIn.text = rm.room; } }
            }
            Item { width: 1; height: 2 }
            SectionHead { title: "Today in " + rm.room; extra: rm.today.length ? String(rm.today.length) : "" }
            Card {
                visible: rm.today.length > 0
                width: parent.width
                implicitHeight: bl.implicitHeight
                Column {
                    id: bl
                    width: parent.width
                    Repeater {
                        model: rm.today
                        Row1 {
                            id: brow
                            required property var modelData
                            required property int index
                            readonly property bool isNow: !!rm.current && rm.current.id === modelData.id
                            readonly property bool past: modelData.status === "done" || rm.endOf(modelData) <= rm.now
                            last: index === rm.today.length - 1
                            tappable: false
                            opacity: past ? 0.5 : 1
                            Column {
                                Layout.preferredWidth: 72
                                spacing: 3
                                MonoLabel { text: T.fmtTime(modelData.startsAt); color: brow.isNow ? Theme.accent : Theme.text2 }
                                MonoLabel { text: T.fmtTime(rm.endOf(modelData)) }
                            }
                            Dot { visible: brow.isNow; tone: "accent"; pulse: true }
                            Txt { Layout.fillWidth: true; text: modelData.title; lines: 2; font.pixelSize: Theme.tSm + 1; font.weight: brow.isNow ? Font.Medium : Font.Normal }
                        }
                    }
                }
            }
            Empty { visible: !rm.today.length; text: "No bookings today. Book a slot, or ask Orbit." }
            Btn {
                visible: !!rm.current
                width: parent.width
                icon: "spark"
                text: "Ask Orbit to draft the minutes"
                onClicked: { Sys.open("work"); Store.ask("Draft minutes and action items for “" + rm.current.title + "” in " + rm.room + (rm.current.notes ? ". Agenda: " + rm.current.notes : "")); }
            }
        }
    }

    Sheet {
        visible: rm.setup
        title: "Room display"
        onClosed: rm.setup = false
        Field { label: "Room name"; hint: "Bookings are events whose venue contains this name."; Input { id: roomIn } }
        Btn {
            width: parent.width; kind: "primary"; text: "Save"
            enabled: roomIn.text.trim() !== ""
            onClicked: { rm.room = roomIn.text.trim(); Native.save("room", rm.room); rm.setup = false; }
        }
        Btn { width: parent.width; icon: "users"; text: "Use as the Conference room scene"; onClicked: { rm.setup = false; Sys.setScene("conference"); } }
    }
}
