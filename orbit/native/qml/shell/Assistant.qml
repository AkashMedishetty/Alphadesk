import QtQuick
import QtQuick.Layouts
import QtQuick.Controls.Basic
import Orbit
import "../js/derive.js" as D
import "../js/intents.js" as I
import "../js/labels.js" as L
import "../js/time.js" as T

// Orbit, the assistant. A sheet that rises from the dock over any app (and the lock screen).
// The PhE mark is its face: the dots run while it works, breathe while it listens.
// Tablet things run on the tablet (open, scenes, brightness, timer, lock…), so it works with the
// hub down; everything else goes to Orbit / Claude, with approvals inline (decide when unlocked).
Item {
    id: orb
    property var thread: []
    readonly property bool open: Sys.assistant
    /** Fully open and settled: everything underneath is hidden, so frames draw only the sheet. */
    readonly property bool covering: open && sheet.y <= height - sheet.height + 0.5
    visible: open || sheet.y < height
    readonly property date nowD: new Date(Store.now)
    readonly property var live: Store.events.filter(function (e) { return e.status === "live"; })[0]
    readonly property var cue: live ? D.dayOfFocus(Store.runsheet.filter(function (r) { return r.eventId === orb.live.id; }), Store.now) : null
    readonly property var needs: D.needsYou(Store.approvals, Store.inbox, Store.reminders, nowD)
    readonly property bool working: thread.some(function (m) { return m.kind === "cmd" && L.isRunning(Store.resolveCommand(m.cmdId)); })
    readonly property string briefing: live ? live.title + " is live." : (needs.approvals + needs.urgent + needs.due ? "A few things wait on you." : "Nothing needs you.")
    readonly property var rows: {
        var out = [];
        if (live && cue && cue.current) out.push(["Now", cue.current.title]);
        if (live && cue && cue.next) out.push(["Next", cue.next.title + (D.runAt(cue.next) < Store.now ? " · running late" : " · " + T.relative(D.runAt(cue.next), Store.now))]);
        var n = [];
        if (needs.approvals) n.push(needs.approvals + (needs.approvals > 1 ? " approvals" : " approval"));
        if (needs.urgent) n.push(needs.urgent + " urgent");
        if (needs.due) n.push(needs.due + " due");
        if (n.length) out.push(["Waiting on you", n.join(" · ")]);
        if (Store.liveSessions.length) out.push(["Agents", Store.liveSessions.length + " at work"]);
        if (Store.conn !== "live" && Store.token) out.push(["Hub", "Offline — requests will queue"]);
        return out;
    }
    readonly property var suggestions: live
        ? ["What's next?", "Push the schedule 10 minutes", "Who's late?", "Draft a WhatsApp to the vendors"]
        : ["Brief me on today", "What needs me?", "Plan tomorrow", "Conference room scene", "Timer 10 minutes"]

    onOpenChanged: {
        if (open) { face.play("drop"); Qt.callLater(function () { input.forceActiveFocus(); }); }
        else input.focus = false;
    }
    onWorkingChanged: working ? face.play("dot-run", true) : face.play("breathe", false)

    function close() { Sys.assistant = false; }
    function ask(text) {
        text = text.trim();
        if (!text) return;
        input.text = "";
        var it = I.parse(text);
        var entry = { id: Date.now() + Math.random(), text: text };
        if (it) { entry.kind = "local"; entry.reply = run(it); }
        else if (!Store.token) { entry.kind = "local"; entry.reply = "I need the hub for that, and this tablet isn't signed in yet."; }
        else { entry.kind = "cmd"; entry.cmdId = Store.command(text); }
        thread = thread.concat([entry]).slice(-30);
        Qt.callLater(function () { convo.positionViewAtEnd(); });
    }
    function run(it) {
        switch (it.action) {
        case "open": close(); Sys.open(it.app); break;
        case "home": close(); Sys.home(); break;
        case "scene": close(); Sys.setScene(it.scene); break;
        case "brightness": Sys.setBrightness(it.value !== undefined ? it.value : Sys.brightness + it.delta); break;
        case "volume": Sys.volume = Math.min(100, it.value); Sys.volumeShownAt = Date.now(); Store.device("POST", "/volume", { percent: Sys.volume }).then(null, function () {}); break;
        case "lock": close(); Sys.lock(); break;
        case "screenoff": close(); Sys.lock(); Sys.setScreen(false); break;
        case "timer": Sys.startTimer(it.seconds); break;
        case "dnd": Sys.dnd = it.on; break;
        case "wifi": Store.device("POST", "/wifi/radio", { on: it.on }).then(function () { Sys.refresh(); }, function () {}); break;
        case "web": close(); Store.device("POST", "/apps/web", { url: it.url }).then(null, function (e) { Store.toast("urgent", e.message); }); break;
        case "time": return "It's " + T.fmtTime(Date.now()) + ", " + T.fmtLongDate(Date.now()) + ".";
        case "battery": return Sys.battery >= 0 ? "Battery " + Sys.battery + "%" + (Sys.charging ? ", charging." : ".") : "I can't read the battery right now.";
        }
        return it.say || "Done.";
    }

    Rectangle {
        anchors.fill: parent
        color: Theme.overlay
        opacity: orb.open ? 1 : 0
        Behavior on opacity { NumberAnimation { duration: Theme.med } }
        MouseArea { anchors.fill: parent; onClicked: orb.close() }
    }

    Rectangle {
        id: sheet
        width: Math.min(880, parent.width - 48)
        height: parent.height - 52
        anchors.horizontalCenter: parent.horizontalCenter
        y: orb.open ? parent.height - height : parent.height + 8
        Behavior on y { NumberAnimation { duration: 460; easing.type: Easing.OutQuint } }
        radius: Theme.rXl
        color: Theme.bg
        border.width: 1
        border.color: Theme.line
        MouseArea { anchors.fill: parent }

        // ── header: the mark, the line, close ──
        RowLayout {
            id: head
            x: 30; y: 24
            width: parent.width - 60
            spacing: 18
            PheMark { id: face; Layout.preferredWidth: 88; width: 88; Component.onCompleted: play("breathe", false) }
            Column {
                Layout.fillWidth: true
                spacing: 4
                Txt { text: orb.briefing; font.pixelSize: Theme.tLg; font.weight: Font.Medium; font.letterSpacing: -0.4 }
                MonoLabel { text: (Store.conn === "live" ? (Store.mockAI ? "Orbit · demo AI" : "Orbit · Claude") : "Orbit · on this tablet") + (Sys.locked ? " · locked" : "") }
            }
            Btn { kind: "ghost"; icon: "x"; onClicked: orb.close() }
        }

        // ── briefing rows (when the conversation is empty) ──
        Column {
            id: brief
            visible: !orb.thread.length
            anchors.top: head.bottom
            anchors.topMargin: 22
            x: 30
            width: parent.width - 60
            spacing: 0
            Repeater {
                model: orb.rows
                Item {
                    required property var modelData
                    required property int index
                    width: brief.width
                    height: 48
                    MonoLabel { width: 150; text: modelData[0]; anchors.verticalCenter: parent.verticalCenter }
                    Txt { x: 160; width: parent.width - 160; text: modelData[1]; lines: 1; font.pixelSize: Theme.tBase; anchors.verticalCenter: parent.verticalCenter }
                    Rectangle { anchors.bottom: parent.bottom; width: parent.width; height: 1; color: Theme.line; visible: index < orb.rows.length - 1 }
                }
            }
        }

        // ── conversation ──
        ListView {
            id: convo
            visible: orb.thread.length > 0
            anchors.top: head.bottom
            anchors.topMargin: 18
            anchors.bottom: chips.top
            anchors.bottomMargin: 14
            x: 30
            width: parent.width - 60
            clip: true
            spacing: 18
            model: orb.thread
            boundsBehavior: Flickable.StopAtBounds
            delegate: Column {
                id: msg
                required property var modelData
                readonly property var cmd: modelData.kind === "cmd" ? Store.resolveCommand(modelData.cmdId) : null
                readonly property var approvals: cmd ? cmd.approvalIds.map(function (a) { return Store.approvals_[a]; }).filter(Boolean) : []
                width: ListView.view.width
                spacing: 10
                Rectangle {
                    anchors.right: parent.right
                    width: Math.min(parent.width * 0.75, ut.implicitWidth + 32)
                    height: ut.implicitHeight + 20
                    radius: height > 50 ? 20 : height / 2
                    color: Theme.strong
                    Txt { id: ut; x: 16; y: 10; width: Math.min(implicitWidth, msg.width * 0.75 - 32); text: modelData.text; color: Theme.strongInk }
                }
                Column {
                    width: parent.width
                    spacing: 8
                    Txt { visible: modelData.kind === "local"; width: parent.width; text: modelData.reply || ""; font.pixelSize: Theme.tBase }
                    Row {
                        visible: !!msg.cmd && !msg.cmd.answer
                        spacing: 12
                        DotLoader { size: 7; running: visible; anchors.verticalCenter: parent.verticalCenter }
                        MonoLabel {
                            anchors.verticalCenter: parent.verticalCenter
                            text: msg.cmd ? (msg.cmd.state === "queued" && msg.cmd.id.indexOf("tmp-") === 0 && Store.conn !== "live" ? "Queued — sends when the hub is back" : (msg.cmd.steps.length ? msg.cmd.steps[msg.cmd.steps.length - 1].label : "Working")) : ""
                        }
                    }
                    Text {
                        visible: !!msg.cmd && !!msg.cmd.answer
                        width: parent.width
                        text: msg.cmd ? msg.cmd.answer : ""
                        textFormat: Text.MarkdownText
                        wrapMode: Text.Wrap
                        color: Theme.text
                        linkColor: Theme.accent
                        font.family: Theme.sans
                        font.pixelSize: Theme.tBase
                        lineHeight: 1.12
                    }
                    Repeater {
                        model: Sys.locked ? [] : msg.approvals
                        ApprovalCard { required property var modelData; approval: modelData; width: msg.width }
                    }
                    MonoLabel { visible: Sys.locked && msg.approvals.length > 0; text: msg.approvals.length + " to approve — unlock to decide"; color: Theme.warn }
                }
            }
        }

        // ── suggestions ──
        Flickable {
            id: chips
            visible: !input.activeFocus || !orb.thread.length
            anchors.bottom: bar.top
            anchors.bottomMargin: 12
            x: 30
            width: parent.width - 60
            height: 36
            contentWidth: chipRow.implicitWidth
            clip: true
            boundsBehavior: Flickable.StopAtBounds
            Row {
                id: chipRow
                spacing: 8
                Repeater {
                    model: orb.suggestions
                    Chip { required property string modelData; text: modelData; implicitHeight: 36; onClicked: orb.ask(modelData) }
                }
            }
        }

        // ── input: a capsule with the blue dot ──
        Rectangle {
            id: bar
            anchors.bottom: parent.bottom
            anchors.bottomMargin: 24
            x: 30
            width: parent.width - 60
            height: 56
            radius: 28
            color: Theme.surface
            border.width: input.activeFocus ? 1.5 : 1
            border.color: input.activeFocus ? Theme.accent : Theme.line2
            RowLayout {
                anchors.fill: parent
                anchors.leftMargin: 22
                anchors.rightMargin: 8
                spacing: 14
                Dot { tone: "accent"; size: 10; pulse: orb.working }
                TextField {
                    id: input
                    Layout.fillWidth: true
                    background: null
                    leftPadding: 0
                    color: Theme.text
                    font.family: Theme.sans
                    font.pixelSize: 17
                    placeholderText: "Ask Orbit, or tell it what to do"
                    placeholderTextColor: Theme.text3
                    onAccepted: orb.ask(text)
                }
                Btn { kind: "primary"; icon: "send"; iconStroke: 2.2; enabled: input.text.trim() !== ""; onClicked: orb.ask(input.text) }
            }
        }
    }
}
