import QtQuick
import QtQuick.Layouts
import QtQuick.Controls.Basic
import Orbit
import "../js/derive.js" as D
import "../js/intents.js" as I
import "../js/labels.js" as L
import "../js/time.js" as T

// Jarvis: the tablet's assistant, over any app and the lock screen. Briefs you from live data,
// does tablet things itself (works with the hub down), sends everything else to Orbit / Claude,
// and shows approvals inline (decide only when unlocked).
Item {
    id: jv
    property var thread: []          // [{id, kind: "local"|"cmd", text, reply, cmd}]
    readonly property date nowD: new Date(Store.now)
    readonly property var live: Store.events.filter(function (e) { return e.status === "live"; })[0]
    readonly property var focus2: live ? D.dayOfFocus(Store.runsheet.filter(function (r) { return r.eventId === jv.live.id; }), Store.now) : null
    readonly property var needs: D.needsYou(Store.approvals, Store.inbox, Store.reminders, nowD)
    readonly property bool thinking: thread.some(function (m) { return m.kind === "cmd" && L.isRunning(Store.resolveCommand(m.cmdId)); })
    readonly property string briefing: {
        var name = Store.me && Store.me.user ? Store.me.user.name.split(" ")[0] : "";
        var parts = [T.greeting(nowD) + (name ? ", " + name : "") + ". It's " + T.fmtTime(nowD) + "."];
        if (live) {
            parts.push(live.title + " is live" + (focus2 && focus2.current ? ": now " + focus2.current.title : "") + (focus2 && focus2.next ? ", next " + focus2.next.title + (D.runAt(focus2.next) < Store.now ? " (running late)" : " " + T.relative(D.runAt(focus2.next), Store.now)) : "") + ".");
            if (live.issues.length) parts.push("Watch out: " + live.issues[0] + ".");
        }
        var n = [];
        if (needs.approvals) n.push(needs.approvals + " approval" + (needs.approvals > 1 ? "s" : ""));
        if (needs.urgent) n.push(needs.urgent + " urgent message" + (needs.urgent > 1 ? "s" : ""));
        if (needs.due) n.push(needs.due + " reminder" + (needs.due > 1 ? "s" : "") + " due");
        parts.push(n.length ? "Waiting on you: " + n.join(", ") + "." : "Nothing needs you right now.");
        if (Store.liveSessions.length) parts.push(Store.liveSessions.length + " agent" + (Store.liveSessions.length > 1 ? "s are" : " is") + " working.");
        if (Store.conn !== "live" && Store.token) parts.push("I can't reach the hub, so I'll queue requests and do tablet things myself.");
        return parts.join(" ");
    }
    readonly property var suggestions: live
        ? ["What's next?", "Push the schedule 10 minutes", "Who's late?", "Draft a WhatsApp to the vendors", "Brief me on " + live.title]
        : ["Brief me on today", "What needs my attention?", "Plan tomorrow", "Start a research agent on…", "Conference room mode", "Set a timer for 10 minutes"]

    function close() { Sys.assistant = false; input.focus = false; }
    function ask(text) {
        text = text.trim();
        if (!text) return;
        input.text = "";
        var it = I.parse(text);
        var entry = { id: Date.now() + Math.random(), text: text };
        if (it) {
            entry.kind = "local";
            entry.reply = run(it);
        } else if (!Store.token) {
            entry.kind = "local";
            entry.reply = "I need the hub for that, and this tablet isn't signed in yet.";
        } else {
            entry.kind = "cmd";
            entry.cmdId = Store.command(text);
        }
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
        case "battery": return Sys.battery >= 0 ? "Battery is at " + Sys.battery + "%" + (Sys.charging ? " and charging." : ".") : "I can't read the battery right now.";
        }
        return it.say || "Done.";
    }

    Rectangle { anchors.fill: parent; color: "#03060b"; opacity: 0.985 }
    MouseArea { anchors.fill: parent } // modal

    // ── left: the core + briefing ──
    Column {
        id: leftCol
        x: 36; y: 28
        width: Math.min(360, jv.width * 0.38)
        spacing: 18
        ArcReactor { size: 168; active: jv.thinking; anchors.horizontalCenter: parent.horizontalCenter }
        Txt { anchors.horizontalCenter: parent.horizontalCenter; text: "J A R V I S"; color: "#7fd8ff"; font.pixelSize: 15; font.weight: Font.DemiBold; font.letterSpacing: 4 }
        Txt { width: parent.width; text: jv.briefing; color: "#d7e9f5"; font.pixelSize: Theme.tSm + 0.5; lineHeight: 1.15; horizontalAlignment: Text.AlignHCenter }
        Row {
            anchors.horizontalCenter: parent.horizontalCenter
            spacing: 8
            Pill { text: Store.conn === "live" ? (Store.mockAI ? "Demo AI" : "Claude") : Store.token ? "Hub offline · queueing" : "Not signed in"; tone: Store.conn === "live" ? "accent" : "warn"; dot: true }
            Pill { visible: Sys.locked; text: "Locked"; tone: "" }
        }
    }

    // ── right: conversation ──
    Item {
        x: leftCol.x + leftCol.width + 30
        y: 22
        width: jv.width - x - 24
        height: jv.height - 22 - 16
        RowLayout {
            id: head
            width: parent.width
            Txt { Layout.fillWidth: true; text: jv.thread.length ? "Conversation" : "How can I help?"; color: "#ffffff"; font.pixelSize: Theme.tLg; font.weight: Font.DemiBold }
            Btn { kind: "ghost"; small: true; text: "Clear"; visible: jv.thread.length > 0; onClicked: jv.thread = [] }
            Btn { kind: "ghost"; icon: "x"; onClicked: jv.close() }
        }
        ListView {
            id: convo
            anchors.top: head.bottom
            anchors.topMargin: 10
            anchors.bottom: chips.top
            anchors.bottomMargin: 10
            width: parent.width
            clip: true
            spacing: 14
            model: jv.thread
            boundsBehavior: Flickable.StopAtBounds
            delegate: Column {
                id: msg
                required property var modelData
                readonly property var cmd: modelData.kind === "cmd" ? Store.resolveCommand(modelData.cmdId) : null
                readonly property var approvals: cmd ? cmd.approvalIds.map(function (a) { return Store.approvals_[a]; }).filter(Boolean) : []
                width: ListView.view.width
                spacing: 8
                Rectangle {
                    anchors.right: parent.right
                    width: Math.min(parent.width * 0.8, ut.implicitWidth + 28)
                    height: ut.implicitHeight + 18
                    radius: 16
                    color: Qt.rgba(127 / 255, 216 / 255, 1, 0.14)
                    Txt { id: ut; x: 14; y: 9; width: Math.min(implicitWidth, msg.width * 0.8 - 28); text: modelData.text; color: "#e6f7ff" }
                }
                Row {
                    spacing: 10
                    width: parent.width
                    Rectangle { width: 26; height: 26; radius: 13; color: "transparent"; border.width: 1.5; border.color: "#7fd8ff"; Rectangle { anchors.centerIn: parent; width: 8; height: 8; radius: 4; color: "#7fd8ff" } }
                    Column {
                        width: parent.width - 36
                        spacing: 6
                        Txt { visible: modelData.kind === "local"; width: parent.width; text: modelData.reply || ""; color: "#ffffff" }
                        Repeater {
                            model: msg.cmd && !msg.cmd.answer ? msg.cmd.steps.slice(-3) : []
                            Txt { required property var modelData; width: parent.width; text: "· " + modelData.label; color: "#9fb7c7"; font.pixelSize: Theme.tSm }
                        }
                        Txt {
                            visible: !!msg.cmd && !msg.cmd.answer && L.isRunning(msg.cmd) && !msg.cmd.steps.length
                            text: msg.cmd && msg.cmd.state === "queued" && msg.cmd.id.indexOf("tmp-") === 0 && Store.conn !== "live" ? "Queued — I'll send it when the hub is back." : "Thinking…"
                            color: "#9fb7c7"
                        }
                        Text {
                            visible: !!msg.cmd && !!msg.cmd.answer
                            width: parent.width
                            text: msg.cmd ? msg.cmd.answer : ""
                            textFormat: Text.MarkdownText
                            wrapMode: Text.Wrap
                            color: "#ffffff"
                            linkColor: "#7fd8ff"
                            font.pixelSize: Theme.tBase
                        }
                        Repeater {
                            model: Sys.locked ? [] : msg.approvals
                            ApprovalCard { required property var modelData; approval: modelData; width: msg.width - 36 }
                        }
                        Txt { visible: Sys.locked && msg.approvals.length > 0; text: msg.approvals.length + " approval" + (msg.approvals.length > 1 ? "s" : "") + " ready — unlock to decide."; color: Theme.warn; font.pixelSize: Theme.tSm }
                    }
                }
            }
            Column {
                visible: !jv.thread.length
                anchors.centerIn: parent
                spacing: 8
                Txt { anchors.horizontalCenter: parent.horizontalCenter; text: "Ask anything, or tell me what to do."; color: "#9fb7c7" }
                Txt { anchors.horizontalCenter: parent.horizontalCenter; text: "“Open WhatsApp” · “Brightness 60” · “Timer 5 minutes” work even offline."; color: "#6f8796"; font.pixelSize: Theme.tXs }
            }
        }
        Flickable {
            id: chips
            anchors.bottom: bar.top
            anchors.bottomMargin: 10
            width: parent.width
            height: 38
            contentWidth: chipRow.implicitWidth
            clip: true
            boundsBehavior: Flickable.StopAtBounds
            Row {
                id: chipRow
                spacing: 8
                Repeater {
                    model: jv.suggestions
                    Rectangle {
                        required property string modelData
                        height: 38; radius: 19
                        width: ct.implicitWidth + 28
                        color: "transparent"
                        border.width: 1; border.color: Qt.rgba(127 / 255, 216 / 255, 1, 0.35)
                        Txt { id: ct; anchors.centerIn: parent; text: modelData; color: "#bfe9ff"; font.pixelSize: Theme.tSm }
                        MouseArea { anchors.fill: parent; onClicked: modelData.slice(-1) === "…" ? (input.text = modelData.slice(0, -1), input.forceActiveFocus()) : jv.ask(modelData) }
                    }
                }
            }
        }
        Rectangle {
            id: bar
            anchors.bottom: parent.bottom
            width: parent.width
            height: 54
            radius: 27
            color: Qt.rgba(1, 1, 1, 0.06)
            border.width: 1
            border.color: input.activeFocus ? "#7fd8ff" : Qt.rgba(1, 1, 1, 0.12)
            RowLayout {
                anchors.fill: parent
                anchors.leftMargin: 20
                anchors.rightMargin: 7
                spacing: 8
                TextField {
                    id: input
                    Layout.fillWidth: true
                    background: null
                    leftPadding: 0
                    color: "#ffffff"
                    font.pixelSize: 16
                    placeholderText: "Talk to Jarvis…"
                    placeholderTextColor: "#6f8796"
                    onAccepted: jv.ask(text)
                }
                Rectangle {
                    width: 40; height: 40; radius: 20
                    color: input.text.trim() ? "#7fd8ff" : Qt.rgba(1, 1, 1, 0.08)
                    Icon { anchors.centerIn: parent; name: "send"; size: 18; stroke: 2.2; color: input.text.trim() ? "#03060b" : "#6f8796" }
                    MouseArea { anchors.fill: parent; onClicked: jv.ask(input.text) }
                }
            }
        }
    }
    Keys.onEscapePressed: jv.close()
}
