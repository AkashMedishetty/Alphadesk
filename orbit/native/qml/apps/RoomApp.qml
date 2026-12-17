import QtQuick
import QtQuick.Layouts
import Orbit
import "../js/time.js" as T

// Conference room display: free / in use / starting soon, the meeting on now with a countdown,
// today's bookings, and book-now / extend / end. Meetings are hub events whose venue is the room.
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
    readonly property color stateColor: state === "busy" ? "#d9404a" : state === "soon" ? "#d99227" : "#1f9d62"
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
        width: parent.width * 0.58
        height: parent.height
        color: rm.stateColor
        Behavior on color { ColorAnimation { duration: 400 } }
        Column {
            x: 40; y: 34
            width: parent.width - 80
            spacing: 6
            Row {
                spacing: 10
                Icon { name: "users"; size: 22; color: "#ffffff"; anchors.verticalCenter: parent.verticalCenter }
                Txt { text: rm.room; color: "#ffffff"; font.pixelSize: Theme.tLg; font.weight: Font.DemiBold }
            }
            Item { width: 1; height: 20 }
            Txt { text: rm.st === "busy" ? "In use" : rm.st === "soon" ? "Starting soon" : "Available"; color: "#ffffff"; font.pixelSize: 64; font.weight: Font.Bold; font.letterSpacing: -2 }
            Txt {
                width: parent.width
                color: Qt.rgba(1, 1, 1, 0.86)
                font.pixelSize: Theme.tLg
                lines: 2
                text: rm.current ? rm.current.title
                     : rm.nextM ? (rm.soon ? rm.nextM.title + " at " + T.fmtTime(rm.nextM.startsAt) : "Free until " + T.fmtTime(rm.freeUntil))
                     : "Free for the rest of the day"
            }
            Item { width: 1; height: 16 }
            Txt {
                visible: !!rm.current
                text: rm.current ? T.countdown(rm.endOf(rm.current) - rm.now) + " left" : ""
                color: "#ffffff"; font.pixelSize: 44; font.weight: Font.DemiBold
            }
            Txt {
                visible: !!rm.current
                text: rm.current ? T.fmtTime(rm.current.startsAt) + " – " + T.fmtTime(rm.endOf(rm.current)) + (rm.current.client ? " · " + rm.current.client : "") : ""
                color: Qt.rgba(1, 1, 1, 0.8); font.pixelSize: Theme.tBase
            }
        }
        Row {
            anchors.left: parent.left
            anchors.leftMargin: 40
            anchors.bottom: parent.bottom
            anchors.bottomMargin: 30
            spacing: 10
            Repeater {
                model: rm.current ? [{ t: "+15 min", f: "ext15" }, { t: "+30 min", f: "ext30" }, { t: "End now", f: "end" }]
                                  : [{ t: "Book 15 min", f: "b15" }, { t: "30 min", f: "b30" }, { t: "1 hour", f: "b60" }]
                Rectangle {
                    required property var modelData
                    height: 56
                    width: bt.implicitWidth + 40
                    radius: 16
                    color: "#ffffff"
                    opacity: (modelData.f.indexOf("b") === 0 && rm.st === "soon" && modelData.f !== "b15") ? 0.5 : 1
                    Txt { id: bt; anchors.centerIn: parent; text: modelData.t; color: rm.stateColor; font.pixelSize: Theme.tMd; font.weight: Font.Bold }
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
    Rectangle {
        x: panel.width
        width: parent.width - panel.width
        height: parent.height
        color: Theme.bg
        Column {
            x: 24; y: 26
            width: parent.width - 48
            spacing: 14
            RowLayout {
                width: parent.width
                Column {
                    Layout.fillWidth: true
                    Txt { text: T.fmtTime(rm.now); font.pixelSize: Theme.t2xl; font.weight: Font.DemiBold }
                    Txt { text: T.fmtLongDate(rm.now); color: Theme.text2; font.pixelSize: Theme.tSm }
                }
                Btn { kind: "ghost"; icon: "settings"; onClicked: { rm.setup = true; roomIn.text = rm.room; } }
            }
            SectionHead { title: "Today in " + rm.room }
            Repeater {
                model: rm.today
                Rectangle {
                    required property var modelData
                    readonly property bool isNow: rm.current && rm.current.id === modelData.id
                    readonly property bool past: modelData.status === "done" || rm.endOf(modelData) <= rm.now
                    width: parent.width
                    height: 58
                    radius: 12
                    color: isNow ? Qt.rgba(rm.stateColor.r, rm.stateColor.g, rm.stateColor.b, 0.15) : Theme.surface
                    border.width: 1
                    border.color: isNow ? rm.stateColor : Theme.line
                    opacity: past ? 0.5 : 1
                    RowLayout {
                        anchors.fill: parent
                        anchors.leftMargin: 14
                        anchors.rightMargin: 14
                        spacing: 12
                        Column {
                            Layout.preferredWidth: 70
                            Txt { text: T.fmtTime(modelData.startsAt); font.pixelSize: Theme.tSm; font.weight: Font.DemiBold }
                            Txt { text: T.fmtTime(rm.endOf(modelData)); font.pixelSize: Theme.tXs; color: Theme.text3 }
                        }
                        Txt { Layout.fillWidth: true; text: modelData.title; lines: 2; font.pixelSize: Theme.tSm }
                    }
                }
            }
            Empty { visible: !rm.today.length; bare: true; text: "No bookings today. Book from the left, or ask Orbit."; icon: "events" }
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
