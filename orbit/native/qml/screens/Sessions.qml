import QtQuick
import QtQuick.Layouts
import Orbit

// Agents: active and finished sessions, total spend, "New session" sheet.
Item {
    id: s
    readonly property var active: Store.sessions.filter(function (x) { return x.state !== "done" && x.state !== "stopped" && x.state !== "error"; })
    readonly property var past: Store.sessions.filter(function (x) { return x.state === "done" || x.state === "stopped" || x.state === "error"; }).slice(0, 50)
    readonly property real spend: Store.sessions.reduce(function (n, x) { return n + (x.costUsd || 0); }, 0)
    property bool open: false
    property bool busy: false

    function create() {
        var title = titleIn.text.trim(), goal = goalIn.text.trim();
        if (!title || !goal) return;
        busy = true;
        var body = { title: title, goal: goal };
        if (startNow.checked) body.autoApprove = true;
        Store.api("POST", "/sessions", body).then(function (res) {
            s.busy = false;
            s.open = false;
            titleIn.text = ""; goalIn.text = "";
            if (res && res.kind) {
                Store.put("approvals", res);
                Store.toast("info", "Session needs your approval to start", { label: "Review", run: function () { Store.go("/approvals/" + res.id); } });
            } else if (res && res.goal) {
                Store.put("sessions", res);
                Store.go("/sessions/" + res.id);
            }
        }, function (e) { s.busy = false; Store.toast("urgent", e.message); });
    }

    Screen {
        id: scr
        anchors.fill: parent
        gap: Theme.s5
        ScreenHead {
            title: "Agents"
            Btn { kind: "primary"; icon: "plus"; text: "New session"; onClicked: s.open = true }
        }
        Txt {
            width: parent.width
            text: "Long-running Claude sessions for builds, tests, simulations and research, from Orbit, your Mac or the cloud."
            color: Theme.text2
        }
        SectionHead { title: "Active · " + s.active.length; extra: "Spent $" + s.spend.toFixed(2) }
        Grid {
            visible: s.active.length > 0
            width: parent.width
            columns: width >= 640 ? 2 : 1
            spacing: 12
            Repeater { model: s.active; SessionCard { required property var modelData; session: modelData; width: (scr.innerWidth - 12 * (parent.columns - 1)) / parent.columns } }
        }
        Empty { visible: !s.active.length; icon: "sessions"; text: "No agents running. Start one, or ask Orbit to run a simulation." }
        SectionHead { visible: s.past.length > 0; title: "Finished" }
        Grid {
            visible: s.past.length > 0
            width: parent.width
            columns: width >= 640 ? 2 : 1
            spacing: 12
            Repeater { model: s.past; SessionCard { required property var modelData; session: modelData; compact: true; width: (scr.innerWidth - 12 * (parent.columns - 1)) / parent.columns } }
        }
    }

    Sheet {
        visible: s.open
        title: "New agent session"
        onClosed: s.open = false
        Field { label: "Title"; Input { id: titleIn; placeholderText: "Seating plan for dealer meet" } }
        Field { label: "Goal"; Area { id: goalIn; rows: 5; placeholderText: "What should the agent do? Include inputs, constraints and what “done” looks like." } }
        RowLayout {
            width: parent.width
            spacing: 14
            Column {
                Layout.fillWidth: true
                spacing: 2
                Txt { width: parent.width; text: "Start now"; font.weight: Font.Medium }
                Txt { width: parent.width; text: "I approve the cost. Owner only; otherwise it waits in Approvals."; color: Theme.text2; font.pixelSize: Theme.tSm }
            }
            Toggle { id: startNow }
        }
        Btn { width: parent.width; kind: "primary"; text: s.busy ? "Starting…" : "Start session"; enabled: !s.busy && titleIn.text.trim() !== "" && goalIn.text.trim() !== ""; onClicked: s.create() }
    }
}
