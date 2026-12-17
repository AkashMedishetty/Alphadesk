import QtQuick
import QtQuick.Layouts
import QtQuick.Controls.Basic
import Orbit
import "../js/glyphs.js" as G
import "../js/time.js" as T
import "../js/labels.js" as L

// Calendar: hub events and reminders in month, week, day and agenda views. Create an event or a
// reminder on the hub; tap an event to open it in Orbit (the work app).
Item {
    id: cl

    component Gl: Icon { property string g: "dot"; source: G.url(g, color, stroke) }
    component GBtn: Rectangle {
        id: gb
        property string g: ""
        signal clicked()
        implicitWidth: 44
        implicitHeight: 44
        radius: 22
        color: "transparent"
        border.width: 1
        border.color: Theme.line2
        Gl { anchors.centerIn: parent; g: gb.g; size: 18; stroke: 2.2; color: Theme.text }
        Press { onClicked: gb.clicked() }
    }

    readonly property bool wide: width >= 760
    readonly property bool narrow: width < 560
    readonly property int pad: narrow ? Theme.s4 : Theme.s6
    readonly property bool twoRows: width < 860
    property string view: Native.load("cal-view") || "month"
    property string returnView: ""
    property double cursor: dayStart(Date.now())
    readonly property double today: dayStart(Store.now)

    // ─── dates ───
    function dayStart(ms) { var d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); }
    function addDays(ms, n) { var d = new Date(ms); d.setDate(d.getDate() + n); return d.getTime(); }
    function addMonths(ms, n) { var d = new Date(ms); d.setDate(1); d.setMonth(d.getMonth() + n); return d.getTime(); }
    function weekStart(ms) { var d = new Date(dayStart(ms)); return addDays(d.getTime(), -((d.getDay() + 6) % 7)); }
    function monthGridStart(ms) { var d = new Date(ms); d.setDate(1); return weekStart(d.getTime()); }
    function sameMonth(a, b) { var x = new Date(a), y = new Date(b); return x.getMonth() === y.getMonth() && x.getFullYear() === y.getFullYear(); }
    function hm(ms) { return T.fmtTime(ms).replace(":00", ""); }

    // ─── data: hub events + reminders, indexed by day ───
    readonly property var all: {
        var out = [];
        Store.events.forEach(function (e) {
            var s = Date.parse(e.startsAt);
            if (isNaN(s)) return;
            var en = e.endsAt ? Date.parse(e.endsAt) : NaN;
            out.push({ type: "event", id: e.id, title: e.title || "Event", start: s, end: isNaN(en) ? s + 3600000 : Math.max(en, s + 1800000), open: isNaN(en),
                       venue: e.venue || "", status: e.status || "", raw: e });
        });
        Store.reminders.forEach(function (r) {
            var d = Date.parse(r.dueAt);
            if (isNaN(d)) return;
            out.push({ type: "reminder", id: r.id, title: r.text || "Reminder", start: d, end: d, done: !!r.done, raw: r });
        });
        return out.sort(function (a, b) { return a.start - b.start; });
    }
    readonly property var index: {
        var m = {};
        all.forEach(function (it) {
            var d = cl.dayStart(it.start), last = it.type === "event" ? cl.dayStart(it.end - 1) : d;
            for (var i = 0; d <= last && i < 62; i++) {
                var k = T.dayKey(d);
                (m[k] = m[k] || []).push(it);
                d = cl.addDays(d, 1);
            }
        });
        return m;
    }
    function on(ms) { return index[T.dayKey(ms)] || []; }
    function multiDay(it) { return it.type === "event" && it.end - it.start >= 20 * 3600000; }
    function when(it, day) {
        if (it.type === "reminder") return hm(it.start);
        if (multiDay(it)) {
            var s = dayStart(it.start), e = dayStart(it.end - 1);
            if (day === s) return "From " + hm(it.start);
            if (day === e) return "Until " + hm(it.end);
            return "All day";
        }
        return hm(it.start) + (it.open ? "" : " – " + hm(it.end));
    }
    function openItem(it) {
        if (it.type === "event") Sys.open("work", "/events/" + it.id);
        else Sys.open("work", "/reminders");
    }

    function setView(v, keepReturn) {
        if (!keepReturn) returnView = "";
        view = v;
        Native.save("cal-view", v);
    }
    function step(dir) {
        if (view === "month") cursor = dayStart(addMonths(cursor, dir));
        else if (view === "week") cursor = addDays(cursor, 7 * dir);
        else if (view === "day") cursor = addDays(cursor, dir);
        else cursor = addDays(cursor, 14 * dir);
    }
    function openDay(ms) { cursor = dayStart(ms); if (view !== "day") { returnView = view; view = "day"; } }
    readonly property string title: {
        var d = new Date(cursor);
        if (view === "month" || view === "agenda") return Qt.formatDate(d, "MMMM yyyy");
        if (view === "day") return narrow ? Qt.formatDate(d, "ddd d MMM") : Qt.formatDate(d, "dddd d MMMM");
        var a = weekStart(cursor), b = addDays(a, 6);
        return sameMonth(a, b) ? Qt.formatDate(new Date(a), "d") + " – " + Qt.formatDate(new Date(b), "d MMM")
                               : Qt.formatDate(new Date(a), "d MMM") + " – " + Qt.formatDate(new Date(b), "d MMM");
    }

    function back() {
        if (sheet.visible) { sheet.visible = false; return true; }
        if (returnView) { var r = returnView; returnView = ""; view = r; return true; }
        return false;
    }

    // ─────────────── head ───────────────
    Item {
        id: head
        x: cl.pad
        y: Theme.s4
        width: cl.width - 2 * cl.pad
        height: cl.twoRows ? 48 + Theme.s2 + 40 : 48

        RowLayout {
            width: parent.width
            height: 48
            spacing: Theme.s2
            Btn { visible: cl.returnView !== ""; kind: "ghost"; icon: "back"; iconSize: 22; onClicked: cl.back() }
            Txt {
                Layout.fillWidth: true
                text: cl.title
                lines: 1
                font.pixelSize: cl.narrow ? 26 : 30
                font.weight: Font.Medium
                font.letterSpacing: -0.9
            }
            Row {
                visible: !cl.twoRows
                spacing: Theme.s1
                Layout.rightMargin: Theme.s2
                Repeater {
                    model: [["month", "Month"], ["week", "Week"], ["day", "Day"], ["agenda", "Agenda"]]
                    Chip { required property var modelData; text: modelData[1]; checked: cl.view === modelData[0]; onClicked: cl.setView(modelData[0]) }
                }
            }
            GBtn { g: "left"; onClicked: cl.step(-1) }
            Btn { small: true; text: "Today"; visible: !cl.twoRows; onClicked: cl.cursor = cl.today }
            GBtn { g: "right"; onClicked: cl.step(1) }
            Btn { kind: "primary"; icon: "plus"; text: cl.narrow ? "" : "New"; onClicked: sheet.openNew(cl.cursor) }
        }
        Row {
            visible: cl.twoRows
            y: 48 + Theme.s2
            spacing: Theme.s1
            Repeater {
                model: [["month", "Month"], ["week", "Week"], ["day", "Day"], ["agenda", cl.narrow ? "List" : "Agenda"]]
                Chip { required property var modelData; text: modelData[1]; checked: cl.view === modelData[0]; onClicked: cl.setView(modelData[0]) }
            }
            Chip { text: "Today"; onClicked: cl.cursor = cl.today }
        }
    }

    // ─────────────── shared pieces ───────────────
    // A row for one item: time in mono, title, venue / kind, status.
    component ItemRow: Item {
        id: ir
        property var it: ({})
        property double day: 0
        property bool last: false
        width: parent ? parent.width : 0
        height: Math.max(60, irCol.implicitHeight + 22)
        RowLayout {
            anchors.fill: parent
            anchors.leftMargin: Theme.s4
            anchors.rightMargin: Theme.s3
            spacing: Theme.s3
            Item {
                Layout.preferredWidth: 22
                Layout.fillHeight: true
                Dot { visible: ir.it.type === "event"; anchors.centerIn: parent; size: 10; tone: ir.it.status === "live" ? "live" : "accent"; pulse: ir.it.status === "live" }
                Check { visible: ir.it.type === "reminder"; anchors.centerIn: parent; on: !!ir.it.done; onClicked: Store.toggleReminder(ir.it.raw) }
            }
            Column {
                id: irCol
                Layout.fillWidth: true
                spacing: 3
                MonoLabel { text: cl.when(ir.it, ir.day); color: Theme.text2 }
                Txt { width: parent.width; text: ir.it.title || ""; lines: 2; font.weight: Font.Medium; color: ir.it.done ? Theme.text3 : Theme.text; font.strikeout: !!ir.it.done }
                Txt { visible: text !== ""; width: parent.width; text: ir.it.type === "event" ? ir.it.venue : "Reminder"; lines: 1; color: Theme.text3; font.pixelSize: Theme.tXs }
            }
            Pill { visible: ir.it.type === "event" && !!ir.it.status && !cl.narrow; text: ir.it.status || ""; tone: L.STATUS_TONE[ir.it.status] || ""; dot: ir.it.status === "live"; pulse: ir.it.status === "live" }
        }
        Rectangle { visible: !ir.last; anchors.bottom: parent.bottom; x: Theme.s4 + 22 + Theme.s3; width: parent.width - x - Theme.s4; height: 1; color: Theme.line }
        Press { z: -1; onClicked: cl.openItem(ir.it) }
    }

    // A list of a day's items in a card, or a calm empty line.
    component DayList: Column {
        id: dl
        property double day: 0
        readonly property var items: cl.on(day)
        spacing: Theme.s3
        SectionHead {
            title: (dl.day === cl.today ? "Today · " : dl.day === cl.addDays(cl.today, 1) ? "Tomorrow · " : "") + Qt.formatDate(new Date(dl.day), "dddd d MMMM")
            titleColor: dl.day === cl.today ? Theme.accent : Theme.text3
        }
        Card {
            visible: dl.items.length > 0
            width: dl.width
            height: dlCol.implicitHeight
            Column {
                id: dlCol
                width: parent.width
                Repeater { model: dl.items; ItemRow { required property var modelData; required property int index; it: modelData; day: dl.day; last: index === dl.items.length - 1 } }
            }
        }
        Txt { visible: dl.items.length === 0; text: "Nothing planned."; color: Theme.text3; font.pixelSize: Theme.tSm }
        Btn { small: true; icon: "plus"; text: "Add on this day"; onClicked: sheet.openNew(dl.day) }
    }

    // Month grid (also the date picker in the sheet when `compact`).
    component MonthGrid: Item {
        id: mg
        property double month: cl.cursor
        property double selected: cl.cursor
        property bool compact: false
        signal picked(double day)
        signal opened(double day)
        readonly property double start: cl.monthGridStart(month)
        readonly property real cw: width / 7
        readonly property real ch: (height - wk.height) / 6
        readonly property bool roomy: !compact && ch >= 72 && cw >= 86
        Row {
            id: wk
            width: parent.width
            height: 26
            Repeater {
                model: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
                MonoLabel { required property string modelData; width: mg.cw; horizontalAlignment: mg.roomy ? Text.AlignLeft : Text.AlignHCenter; leftPadding: mg.roomy ? 10 : 0; text: mg.compact ? modelData.charAt(0) : modelData }
            }
        }
        Repeater {
            model: 42
            Item {
                id: cell
                required property int index
                readonly property double day: cl.addDays(mg.start, index)
                readonly property bool inMonth: cl.sameMonth(day, mg.month)
                readonly property bool isToday: day === cl.today
                readonly property bool isSel: day === mg.selected
                readonly property var items: mg.compact ? [] : cl.on(day)
                x: (index % 7) * mg.cw
                y: wk.height + Math.floor(index / 7) * mg.ch
                width: mg.cw
                height: mg.ch
                Rectangle {
                    anchors.fill: parent
                    anchors.margins: mg.compact ? 2 : 3
                    radius: mg.roomy ? Theme.r : height / 2
                    color: cell.isSel ? (mg.compact ? Theme.strong : Theme.strongSoft) : "transparent"
                }
                // the day number; today sits in a violet dot
                Rectangle {
                    id: num
                    width: 30
                    height: 30
                    radius: 15
                    x: mg.roomy ? 8 : (parent.width - width) / 2
                    y: mg.roomy ? 8 : mg.compact ? (parent.height - height) / 2 : Math.max(4, (parent.height - 30 - 12) / 2)
                    color: cell.isToday && !mg.compact ? Theme.strong : "transparent"
                    Txt {
                        anchors.centerIn: parent
                        text: new Date(cell.day).getDate()
                        font.pixelSize: mg.compact ? Theme.tSm + 1 : Theme.tBase
                        font.weight: cell.isToday || cell.isSel ? Font.Medium : Font.Normal
                        color: mg.compact ? (cell.isSel ? Theme.strongInk : cell.isToday ? Theme.accent : cell.inMonth ? Theme.text : Theme.text3)
                                          : cell.isToday ? Theme.strongInk : cell.inMonth ? Theme.text : Theme.text3
                    }
                }
                // roomy cells: up to two titles; otherwise dots
                Column {
                    visible: mg.roomy
                    x: 8
                    y: 44
                    width: parent.width - 14
                    spacing: 3
                    Repeater {
                        model: mg.roomy ? cell.items.slice(0, cell.items.length > 2 ? 1 : 2) : []
                        Row {
                            required property var modelData
                            spacing: 5
                            width: parent.width
                            Rectangle {
                                anchors.verticalCenter: parent.verticalCenter
                                width: 6; height: 6; radius: 3
                                color: modelData.type === "event" ? Theme.accent : "transparent"
                                border.width: modelData.type === "event" ? 0 : 1.5
                                border.color: Theme.strong
                            }
                            Txt { width: parent.width - 11; text: modelData.title; lines: 1; font.pixelSize: Theme.tXs; color: cell.inMonth ? Theme.text2 : Theme.text3 }
                        }
                    }
                    MonoLabel { visible: cell.items.length > 2; text: "+" + (cell.items.length - 1) + " more" }
                }
                Row {
                    visible: !mg.roomy && !mg.compact && cell.items.length > 0
                    anchors.horizontalCenter: parent.horizontalCenter
                    y: num.y + num.height + 4
                    spacing: 3
                    Repeater {
                        model: Math.min(3, cell.items.length)
                        Rectangle {
                            required property int index
                            readonly property var it: cell.items[index]
                            width: 6; height: 6; radius: 3
                            color: it && it.type === "event" ? Theme.accent : "transparent"
                            border.width: it && it.type === "event" ? 0 : 1.5
                            border.color: Theme.strong
                        }
                    }
                }
                MouseArea {
                    anchors.fill: parent
                    onClicked: { if (cell.isSel && !mg.compact) mg.opened(cell.day); else mg.picked(cell.day); }
                }
            }
        }
    }

    // ─────────────── month ───────────────
    Item {
        id: monthView
        visible: cl.view === "month"
        anchors.top: head.bottom
        anchors.topMargin: Theme.s4
        anchors.bottom: parent.bottom
        x: cl.pad
        width: cl.width - 2 * cl.pad
        readonly property bool sideList: cl.wide && width > height * 1.2
        MonthGrid {
            id: grid
            width: monthView.sideList ? parent.width - 300 - Theme.s6 : parent.width
            height: monthView.sideList ? parent.height - Theme.s4 : Math.min(parent.height * 0.56, width * 0.9)
            onPicked: function (d) { cl.cursor = d; }
            onOpened: function (d) { cl.openDay(d); }
        }
        Flickable {
            x: monthView.sideList ? grid.width + Theme.s6 : 0
            y: monthView.sideList ? 0 : grid.height + Theme.s3
            width: monthView.sideList ? 300 : parent.width
            height: parent.height - y
            contentHeight: dayList.implicitHeight + Theme.s6
            clip: true
            boundsBehavior: Flickable.StopAtBounds
            DayList { id: dayList; width: parent.width; day: cl.cursor }
            Rectangle { visible: !monthView.sideList; width: parent.width; height: 1; color: Theme.line; y: -Theme.s2 }
        }
    }

    // ─────────────── week + day: an hour timeline ───────────────
    Item {
        id: tl
        visible: cl.view === "week" || cl.view === "day"
        anchors.top: head.bottom
        anchors.topMargin: Theme.s3
        anchors.bottom: parent.bottom
        x: cl.pad
        width: cl.width - 2 * cl.pad
        readonly property int ndays: cl.view === "week" ? 7 : 1
        readonly property double first: cl.view === "week" ? cl.weekStart(cl.cursor) : cl.cursor
        readonly property var days: { var a = []; for (var i = 0; i < ndays; i++) a.push(cl.addDays(first, i)); return a; }
        readonly property int gutter: 52
        readonly property real colW: (width - gutter) / ndays
        readonly property int hourH: 56
        // events that run 20 h or more go in a strip above the hours
        readonly property var spans: cl.all.filter(function (it) { return cl.multiDay(it) && it.end > tl.first && it.start < cl.addDays(tl.first, tl.ndays); })

        // day headers
        Row {
            id: dayHead
            x: tl.gutter
            height: cl.view === "week" ? 58 : 0
            visible: cl.view === "week"
            Repeater {
                model: tl.days
                Item {
                    required property var modelData
                    readonly property bool isToday: modelData === cl.today
                    width: tl.colW
                    height: 58
                    Column {
                        anchors.centerIn: parent
                        spacing: 4
                        MonoLabel { anchors.horizontalCenter: parent.horizontalCenter; text: Qt.formatDate(new Date(modelData), "ddd"); color: parent.parent.isToday ? Theme.accent : Theme.text3 }
                        Rectangle {
                            anchors.horizontalCenter: parent.horizontalCenter
                            width: 32; height: 32; radius: 16
                            color: parent.parent.isToday ? Theme.strong : "transparent"
                            Txt { anchors.centerIn: parent; text: new Date(modelData).getDate(); font.weight: Font.Medium; color: parent.parent.parent.isToday ? Theme.strongInk : Theme.text }
                        }
                    }
                    MouseArea { anchors.fill: parent; onClicked: cl.openDay(modelData) }
                }
            }
        }
        // multi-day strip
        Item {
            id: strip
            anchors.top: dayHead.bottom
            anchors.topMargin: tl.spans.length ? 6 : 0
            width: parent.width
            height: tl.spans.length ? Math.min(3, tl.spans.length) * 34 : 0
            MonoLabel { visible: tl.spans.length > 0; y: 9; text: "All day" }
            Repeater {
                model: tl.spans.slice(0, 3)
                Rectangle {
                    required property var modelData
                    required property int index
                    readonly property real a: Math.max(0, (cl.dayStart(modelData.start) - tl.first) / 86400000)
                    readonly property real b: Math.min(tl.ndays, (cl.dayStart(modelData.end - 1) - tl.first) / 86400000 + 1)
                    x: tl.gutter + Math.round(a) * tl.colW + 2
                    y: index * 34
                    width: Math.max(tl.colW, (Math.round(b) - Math.round(a)) * tl.colW) - 4
                    height: 30
                    radius: 15
                    color: Theme.accentSoft
                    Row {
                        x: 12
                        anchors.verticalCenter: parent.verticalCenter
                        spacing: 7
                        Rectangle { width: 6; height: 6; radius: 3; color: Theme.accent; anchors.verticalCenter: parent.verticalCenter }
                        Txt { width: Math.max(0, parent.parent.width - 36); text: modelData.title; lines: 1; font.pixelSize: Theme.tXs + 1; font.weight: Font.Medium; color: Theme.text; anchors.verticalCenter: parent.verticalCenter }
                    }
                    Press { onClicked: cl.openItem(modelData) }
                }
            }
        }
        Rectangle { anchors.top: strip.bottom; anchors.topMargin: 6; width: parent.width; height: 1; color: Theme.line }

        Flickable {
            id: hours
            anchors.top: strip.bottom
            anchors.topMargin: 7
            anchors.bottom: parent.bottom
            width: parent.width
            contentHeight: 24 * tl.hourH + 20
            clip: true
            boundsBehavior: Flickable.StopAtBounds
            ScrollIndicator.vertical: ScrollIndicator { }
            function home() {
                var h = 8;
                if (tl.days.indexOf(cl.today) >= 0) h = Math.max(0, new Date(Store.now).getHours() - 1);
                // pull up to the first timed item of these days, so its title is in view
                tl.days.forEach(function (d) {
                    cl.on(d).forEach(function (it) { if (!cl.multiDay(it) && it.start >= d) h = Math.min(h, new Date(it.start).getHours()); });
                });
                contentY = Math.max(0, Math.min(contentHeight - height, h * tl.hourH));
            }
            Connections { target: tl; function onVisibleChanged() { if (tl.visible) Qt.callLater(hours.home); } function onFirstChanged() { Qt.callLater(hours.home); } }
            Component.onCompleted: Qt.callLater(home)

            Item {
                width: parent.width
                height: 24 * tl.hourH + 20
                // hour lines and labels
                Repeater {
                    model: 24
                    Item {
                        required property int index
                        y: 10 + index * tl.hourH
                        width: parent.width
                        MonoLabel { visible: index > 0; y: -7; width: tl.gutter - 10; horizontalAlignment: Text.AlignRight; text: index === 12 ? "12 pm" : index < 12 ? index + " am" : (index - 12) + " pm"; font.capitalization: Font.MixedCase }
                        Rectangle { x: tl.gutter; width: parent.width - tl.gutter; height: 1; color: Theme.line }
                    }
                }
                // column separators (week)
                Repeater {
                    model: tl.ndays > 1 ? tl.ndays : 0
                    Rectangle { required property int index; x: tl.gutter + index * tl.colW; y: 10; width: 1; height: 24 * tl.hourH; color: Theme.line }
                }
                // timed items per day
                Repeater {
                    model: tl.days
                    Item {
                        id: col
                        required property var modelData
                        required property int index
                        readonly property double day: modelData
                        readonly property var items: cl.on(day).filter(function (it) { return !cl.multiDay(it); })
                        // greedy lanes so overlapping blocks sit side by side
                        readonly property var lanes: {
                            var ends = [], out = [];
                            items.forEach(function (it) {
                                // in the week, reminders are ring dots on the column edge and take no lane
                                if (tl.ndays > 1 && it.type === "reminder") { out.push({ it: it, s: it.start, e: it.start, lane: -1 }); return; }
                                var s = Math.max(it.start, col.day), e = it.type === "reminder" ? s + 30 * 60000 : Math.min(it.end, cl.addDays(col.day, 1));
                                var l = 0;
                                while (l < ends.length && ends[l] > s) l++;
                                ends[l] = e;
                                out.push({ it: it, s: s, e: e, lane: l });
                            });
                            var n = Math.max(1, ends.length);
                            out.forEach(function (o) { o.n = n; });
                            return out;
                        }
                        x: tl.gutter + index * tl.colW
                        y: 10
                        width: tl.colW
                        height: 24 * tl.hourH
                        Repeater {
                            model: col.lanes.filter(function (o) { return o.lane < 0; })
                            Rectangle {
                                required property var modelData
                                x: col.width - 17
                                y: (modelData.s - col.day) / 3600000 * tl.hourH - 7
                                width: 14; height: 14; radius: 7
                                color: Theme.bg
                                border.width: 2
                                border.color: Theme.strong
                                Rectangle { anchors.centerIn: parent; visible: !!parent.modelData.it.done; width: 6; height: 6; radius: 3; color: Theme.accent }
                                MouseArea { anchors.fill: parent; anchors.margins: -12; onClicked: cl.openItem(parent.modelData.it) }
                            }
                        }
                        Repeater {
                            model: col.lanes.filter(function (o) { return o.lane >= 0; })
                            Rectangle {
                                id: blk
                                required property var modelData
                                readonly property var it: modelData.it
                                readonly property bool rem: it.type === "reminder"
                                readonly property real w: (col.width - (tl.ndays > 1 ? 18 : 4)) / modelData.n
                                x: 2 + modelData.lane * w
                                y: (modelData.s - col.day) / 3600000 * tl.hourH + 1
                                width: w - 2
                                height: Math.max(rem ? 26 : 30, (modelData.e - modelData.s) / 3600000 * tl.hourH - 2)
                                radius: rem ? 13 : 10
                                color: rem ? Theme.surface : Qt.tint(Theme.bg, it.status === "live" ? Theme.successSoft : Theme.accentSoft)
                                border.width: rem ? 1 : 0
                                border.color: Theme.line2
                                clip: true
                                Row {
                                    visible: blk.rem
                                    x: 8
                                    anchors.verticalCenter: parent.verticalCenter
                                    spacing: 6
                                    Rectangle { width: 7; height: 7; radius: 3.5; color: blk.it.done ? Theme.strong : "transparent"; border.width: 1.5; border.color: Theme.strong; anchors.verticalCenter: parent.verticalCenter }
                                    Txt { width: blk.width - 30; text: blk.it.title; lines: 1; font.pixelSize: Theme.tXs; color: blk.it.done ? Theme.text3 : Theme.text; anchors.verticalCenter: parent.verticalCenter }
                                }
                                Column {
                                    visible: !blk.rem
                                    x: 8
                                    y: 5
                                    width: blk.width - 14
                                    spacing: 1
                                    Txt { width: parent.width; text: blk.it.title; lines: blk.height > 60 ? 2 : 1; font.pixelSize: Theme.tXs + 1; font.weight: Font.Medium; color: Theme.text }
                                    Txt { visible: blk.height > 44; width: parent.width; text: cl.hm(blk.it.start) + (blk.it.venue ? " · " + blk.it.venue : ""); lines: 1; font.pixelSize: Theme.t2xs + 1; color: Theme.text2 }
                                }
                                Press { onClicked: cl.openItem(blk.it) }
                            }
                        }
                    }
                }
                // now: a blue line with the dot at its start
                Item {
                    readonly property int di: tl.days.indexOf(cl.today)
                    visible: di >= 0
                    x: tl.gutter + Math.max(0, di) * tl.colW - 5
                    y: 10 + (Store.now - cl.today) / 3600000 * tl.hourH - 5
                    width: tl.colW + 5
                    height: 10
                    Rectangle { x: 5; y: 4; width: parent.width - 5; height: 2; color: Theme.accent }
                    Rectangle { width: 10; height: 10; radius: 5; color: Theme.accent }
                }
            }
        }
    }

    // ─────────────── agenda ───────────────
    ListView {
        id: agenda
        visible: cl.view === "agenda"
        anchors.top: head.bottom
        anchors.topMargin: Theme.s4
        anchors.bottom: parent.bottom
        x: cl.pad
        width: cl.width - 2 * cl.pad
        clip: true
        spacing: Theme.s5
        boundsBehavior: Flickable.StopAtBounds
        bottomMargin: Theme.s6
        ScrollIndicator.vertical: ScrollIndicator { }
        readonly property double from: cl.cursor < cl.today && cl.sameMonth(cl.cursor, cl.today) ? cl.today : cl.cursor
        model: {
            var out = [];
            for (var i = 0, d = from; i < 120; i++, d = cl.addDays(d, 1)) if (cl.on(d).length) out.push(d);
            return out;
        }
        delegate: Column {
            id: ad
            required property var modelData
            width: agenda.width
            spacing: Theme.s3
            readonly property var items: cl.on(modelData)
            SectionHead {
                title: (ad.modelData === cl.today ? "Today · " : ad.modelData === cl.addDays(cl.today, 1) ? "Tomorrow · " : "") + Qt.formatDate(new Date(ad.modelData), "dddd d MMMM")
                titleColor: ad.modelData === cl.today ? Theme.accent : Theme.text3
            }
            Card {
                width: parent.width
                height: adCol.implicitHeight
                Column {
                    id: adCol
                    width: parent.width
                    Repeater { model: ad.items; ItemRow { required property var modelData; required property int index; it: modelData; day: ad.modelData; last: index === ad.items.length - 1 } }
                }
            }
        }
        Txt { visible: agenda.count === 0; y: Theme.s6; text: "Nothing planned in the next four months."; color: Theme.text3 }
    }

    // ─────────────── new event / reminder ───────────────
    // Times as capsules every 30 minutes; the strip scrolls to the chosen one.
    component TimeStrip: ListView {
        id: ts
        property int minutes: 600
        signal chose(int m)
        height: 44
        orientation: ListView.Horizontal
        spacing: Theme.s2
        clip: true
        boundsBehavior: Flickable.StopAtBounds
        model: 48
        delegate: Component { Rectangle {
            required property int index
            readonly property int m: index * 30
            readonly property bool on: ts.minutes === m
            width: tsTxt.implicitWidth + 26
            height: 40
            y: 2
            radius: 20
            color: on ? Theme.strong : "transparent"
            border.width: on ? 0 : 1
            border.color: Theme.line2
            Txt {
                id: tsTxt
                anchors.centerIn: parent
                text: { var d = new Date(2000, 0, 1, Math.floor(parent.m / 60), parent.m % 60); return T.fmtTime(d); }
                font.pixelSize: Theme.tSm
                font.family: Theme.mono
                color: parent.on ? Theme.strongInk : Theme.text2
            }
            MouseArea { anchors.fill: parent; anchors.topMargin: -4; anchors.bottomMargin: -4; onClicked: ts.chose(parent.m) }
        } }
        function center() { positionViewAtIndex(Math.round(minutes / 30), ListView.Center); }
        onMinutesChanged: Qt.callLater(center)
        Component.onCompleted: Qt.callLater(center)
    }

    Sheet {
        id: sheet
        visible: false
        title: kind === "event" ? "New event" : "New reminder"
        onClosed: visible = false
        property string kind: "event"
        property double day: cl.cursor
        property double month: cl.cursor
        property int minutes: 600
        property int duration: 120
        property bool busy: false
        function openNew(d) {
            day = cl.dayStart(d);
            month = day;
            var now = new Date(Store.now);
            minutes = day === cl.today ? Math.min(23 * 60 + 30, (now.getHours() + 1) * 60) : (kind === "event" ? 600 : 540);
            evTitle.text = ""; evClient.text = ""; evVenue.text = ""; remText.text = "";
            busy = false;
            visible = true;
        }
        readonly property double startMs: day + minutes * 60000
        readonly property bool ready: kind === "event" ? evTitle.text.trim() !== "" && evClient.text.trim() !== "" : remText.text.trim() !== ""
        function submit() {
            if (!ready || busy) return;
            busy = true;
            var start = new Date(startMs);
            if (kind === "event") {
                var body = { title: evTitle.text.trim(), client: evClient.text.trim(), startsAt: start.toISOString(), status: "confirmed", vendorIds: [], issues: [] };
                if (evVenue.text.trim()) body.venue = evVenue.text.trim();
                if (duration > 0) body.endsAt = new Date(startMs + duration * 60000).toISOString();
                Store.api("POST", "/events", body).then(function (e) {
                    sheet.busy = false;
                    if (e && e.id) Store.put("events", e);
                    sheet.visible = false;
                    cl.cursor = sheet.day;
                    Store.toast("success", "Event added · " + T.fmtDay(start) + ", " + T.fmtTime(start));
                }, function (e) { sheet.busy = false; Store.toast("urgent", e.message); });
            } else {
                Store.api("POST", "/reminders", { text: remText.text.trim(), dueAt: start.toISOString(), done: false }).then(function (r) {
                    sheet.busy = false;
                    if (r && r.id) Store.put("reminders", r);
                    sheet.visible = false;
                    cl.cursor = sheet.day;
                    Store.toast("success", "Reminder set · " + T.fmtDay(start) + ", " + T.fmtTime(start));
                }, function (e) { sheet.busy = false; Store.toast("urgent", e.message); });
            }
        }

        Row {
            spacing: Theme.s2
            Chip { text: "Event"; checked: sheet.kind === "event"; onClicked: sheet.kind = "event" }
            Chip { text: "Reminder"; checked: sheet.kind === "reminder"; onClicked: sheet.kind = "reminder" }
        }
        Field { visible: sheet.kind === "event"; label: "Title"; Input { id: evTitle; placeholderText: "Sangeet rehearsal" } }
        Field { visible: sheet.kind === "event"; label: "Client"; Input { id: evClient; placeholderText: "Mehta–Kapoor family" } }
        Field { visible: sheet.kind === "event"; label: "Venue (optional)"; Input { id: evVenue; placeholderText: "The Oberoi Udaivilas" } }
        Field { visible: sheet.kind === "reminder"; label: "Remind me to"; Input { id: remText; placeholderText: "Call the florist"; onAccepted: sheet.submit() } }

        // date: a small month with the chosen day in a violet capsule
        Column {
            width: parent.width
            spacing: Theme.s2
            RowLayout {
                width: parent.width
                MonoLabel { Layout.fillWidth: true; text: "Date · " + Qt.formatDate(new Date(sheet.day), "ddd d MMM"); color: Theme.text2 }
                GBtn { g: "left"; implicitWidth: 40; implicitHeight: 40; border.width: 0; onClicked: sheet.month = cl.addMonths(sheet.month, -1) }
                Txt { text: Qt.formatDate(new Date(sheet.month), "MMMM yyyy"); font.pixelSize: Theme.tSm; font.weight: Font.Medium; Layout.preferredWidth: 116; horizontalAlignment: Text.AlignHCenter }
                GBtn { g: "right"; implicitWidth: 40; implicitHeight: 40; border.width: 0; onClicked: sheet.month = cl.addMonths(sheet.month, 1) }
            }
            MonthGrid {
                width: parent.width
                height: 26 + 6 * 40
                compact: true
                month: sheet.month
                selected: sheet.day
                onPicked: function (d) { sheet.day = d; if (!cl.sameMonth(d, sheet.month)) sheet.month = d; }
            }
        }
        // time
        Column {
            width: parent.width
            spacing: Theme.s2
            MonoLabel { text: (sheet.kind === "event" ? "Starts · " : "At · ") + T.fmtTime(sheet.startMs); color: Theme.text2 }
            TimeStrip { width: parent.width; minutes: sheet.minutes; onChose: function (m) { sheet.minutes = m; } }
        }
        Column {
            visible: sheet.kind === "event"
            width: parent.width
            spacing: Theme.s2
            MonoLabel { text: "Length" + (sheet.duration > 0 ? " · until " + T.fmtTime(sheet.startMs + sheet.duration * 60000) : ""); color: Theme.text2 }
            Flow {
                width: parent.width
                spacing: Theme.s2
                Repeater {
                    model: [[0, "Open"], [60, "1 h"], [120, "2 h"], [180, "3 h"], [300, "5 h"], [480, "8 h"]]
                    Chip { required property var modelData; text: modelData[1]; checked: sheet.duration === modelData[0]; onClicked: sheet.duration = modelData[0] }
                }
            }
        }
        RowLayout {
            width: parent.width
            spacing: Theme.s2
            DotLoader { visible: sheet.busy }
            Item { Layout.fillWidth: true }
            Btn { kind: "ghost"; text: "Cancel"; onClicked: sheet.visible = false }
            Btn { kind: "primary"; text: sheet.kind === "event" ? "Add event" : "Add reminder"; enabled: sheet.ready && !sheet.busy; onClicked: sheet.submit() }
        }
    }
}
