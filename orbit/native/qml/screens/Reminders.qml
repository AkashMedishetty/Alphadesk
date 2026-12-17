import QtQuick
import QtQuick.Layouts
import QtQuick.Controls.Basic
import Orbit
import "../js/derive.js" as D
import "../js/time.js" as T

// Reminders: quick add in plain words, add with a set time, grouped list with swipe-to-complete.
Screen {
    id: s
    gap: Theme.s5
    readonly property var order: [["overdue", "Overdue"], ["today", "Today"], ["upcoming", "Upcoming"], ["done", "Done"]]
    readonly property var groups: {
        var now = new Date(Store.now);
        var g = { overdue: [], today: [], upcoming: [], done: [] };
        Store.reminders.forEach(function (r) { g[D.reminderGroup(r, now)].push(r); });
        g.done = g.done.reverse().slice(0, 30);
        return g;
    }
    property bool manual: false
    property bool busy: false
    property int repeatIdx: 0

    function addQuick() {
        var t = quick.text.trim();
        if (!t) return;
        quick.text = "";
        var text = /^remind/i.test(t) ? t : "Remind me " + (/^(to|about|at|in|on|tomorrow|tonight)\b/i.test(t) ? "" : "to ") + t;
        Store.ask(text);
    }
    function addManual() {
        if (!mText.text.trim()) return;
        var due = new Date(dueDay.value);
        due.setHours(dueHour.value, dueMin.value * 5, 0, 0);
        busy = true;
        var body = { text: mText.text.trim(), dueAt: due.toISOString(), done: false };
        var rep = ["", "daily", "weekdays", "weekly", "monthly"][s.repeatIdx];
        if (rep) body.repeat = rep;
        Store.api("POST", "/reminders", body).then(function (r) {
            s.busy = false;
            if (r && r.id) Store.put("reminders", r);
            mText.text = "";
            s.repeatIdx = 0;
            s.manual = false;
            Store.toast("success", "Reminder added");
        }, function (e) { s.busy = false; Store.toast("urgent", e.message); });
    }
    function remove(r) {
        var before = r;
        Store.drop("reminders", r.id);
        Store.api("DELETE", "/reminders/" + r.id).then(function (res) {
            // Members' deletes become an approval: keep the reminder until it is approved.
            if (res && res.kind) {
                Store.put("reminders", before);
                Store.put("approvals", res);
                Store.toast("info", "Delete sent for approval", { label: "Review", run: function () { Store.go("/approvals/" + res.id); } });
            }
        }, function (e) { Store.put("reminders", before); Store.toast("urgent", e.message); });
    }

    ScreenHead {
        title: "Reminders"
        Btn { icon: s.manual ? "x" : "plus"; text: s.manual ? "Close" : "Set a time"; onClicked: s.manual = !s.manual }
    }

    // quick add in plain words: a capsule with the blue dot
    Rectangle {
        width: parent.width
        height: 52
        radius: height / 2
        color: Theme.surface
        border.width: quick.activeFocus ? 1.5 : 1
        border.color: quick.activeFocus ? Theme.accent : Theme.line2
        RowLayout {
            anchors.fill: parent
            anchors.leftMargin: 20
            anchors.rightMargin: 6
            spacing: 12
            Dot { tone: "accent"; size: 9 }
            TextField {
                id: quick
                Layout.fillWidth: true
                placeholderText: "Call the caterer tomorrow at 10"
                placeholderTextColor: Theme.text3
                color: Theme.text
                font.family: Theme.sans
                font.pixelSize: 16
                background: null
                leftPadding: 0
                onAccepted: s.addQuick()
            }
            Btn { small: true; kind: "primary"; text: "Add reminder"; enabled: quick.text.trim() !== ""; onClicked: s.addQuick() }
        }
    }

    Card {
        visible: s.manual
        width: parent.width
        implicitHeight: mcol.implicitHeight + 40
        Column {
            id: mcol
            x: 20; y: 20
            width: parent.width - 40
            spacing: 16
            Field { label: "Reminder"; Input { id: mText; placeholderText: "Send invoice to Brightline" } }
            Field {
                label: "When"
                Flow {
                    spacing: 8
                    Picker {
                        id: dueDay
                        width: 160
                        readonly property double base: { var d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); }
                        entries: 60
                        display: function (i) { return i === 0 ? "Today" : i === 1 ? "Tomorrow" : T.fmtDay(base + i * 86400000); }
                        pick: new Date().getHours() === 23 ? 1 : 0
                        readonly property double value: base + pick * 86400000
                    }
                    Picker { id: dueHour; width: 100; entries: 24; pick: (new Date().getHours() + 1) % 24; display: function (i) { return (i % 12 || 12) + (i < 12 ? " am" : " pm"); }; readonly property int value: pick }
                    Picker { id: dueMin; width: 88; entries: 12; pick: 0; display: function (i) { return ":" + (i < 2 ? "0" : "") + i * 5; }; readonly property int value: pick }
                }
            }
            Field {
                label: "Repeat"
                Flow {
                    spacing: 8
                    Repeater {
                        model: ["Never", "Daily", "Weekdays", "Weekly", "Monthly"]
                        Chip { required property string modelData; required property int index; text: modelData; checked: s.repeatIdx === index; onClicked: s.repeatIdx = index }
                    }
                }
            }
            Btn { kind: "primary"; text: s.busy ? "Saving" : "Save reminder"; enabled: !s.busy && mText.text.trim() !== ""; onClicked: s.addManual() }
        }
    }

    Repeater {
        model: s.order
        ReminderGroup {
            required property var modelData
            width: s.innerWidth
            k: modelData[0]
            label: modelData[1]
            items: s.groups[modelData[0]]
            onRemove: function (r) { s.remove(r); }
        }
    }
    Empty { visible: !Store.reminders.length; icon: "bell"; text: "No reminders. Type one above, in plain words." }
}
