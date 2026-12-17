import QtQuick
import QtQuick.Layouts
import Orbit

// Agents: start a Claude agent from a template, watch running ones, open a session's live log.
Item {
    id: ag
    property string openId: ""
    property var draft: null
    function back() { if (draft) { draft = null; return true; } if (openId) { openId = ""; return true; } return false; }
    readonly property var templates: [
        { icon: "search", color: "#3f8cff", title: "Research", goal: "Research ", hint: "a topic, venue, vendor or market — with sources" },
        { icon: "spark", color: "#9b6bff", title: "Simulate", goal: "Run a simulation of ", hint: "guest flow, queues, budgets, seating" },
        { icon: "terminal", color: "#2fb67c", title: "Build & test", goal: "Build and test ", hint: "a script, page or automation on your Mac" },
        { icon: "edit", color: "#e8a33a", title: "Draft", goal: "Draft ", hint: "proposals, run-sheets, emails, briefs" },
        { icon: "events", color: "#e5484d", title: "Plan an event", goal: "Plan ", hint: "timeline, vendors, budget, risks" },
        { icon: "wallet", color: "#4a90a4", title: "Budget check", goal: "Check the budget for ", hint: "spend vs plan, what to cut" }
    ]
    readonly property var active: Store.sessions.filter(function (x) { return x.state !== "done" && x.state !== "stopped" && x.state !== "error"; })
    readonly property var past: Store.sessions.filter(function (x) { return x.state === "done" || x.state === "stopped" || x.state === "error"; }).slice(0, 20)
    property bool busy: false

    function start() {
        var title = titleIn.text.trim(), goal = goalIn.text.trim();
        if (!title || !goal) return;
        busy = true;
        Store.api("POST", "/sessions", { title: title, goal: goal, autoApprove: true }).then(function (res) {
            ag.busy = false; ag.draft = null;
            if (res && res.kind) { Store.put("approvals", res); Store.toast("info", "Waiting for approval to start", { label: "Review", run: function () { Sys.open("work", "/approvals/" + res.id); } }); }
            else if (res && res.goal) { Store.put("sessions", res); ag.openId = res.id; }
        }, function (e) { ag.busy = false; Store.toast("urgent", e.message); });
    }

    Screen {
        id: scr
        anchors.fill: parent
        visible: !ag.openId
        gap: Theme.s5
        ScreenHead { title: "Agents"; Pill { text: Store.liveSessions.length + " running"; tone: Store.liveSessions.length ? "accent" : ""; anchors.verticalCenter: parent.verticalCenter } }
        SectionHead { title: "Start an agent" }
        Grid {
            width: parent.width
            columns: 3
            spacing: 12
            Repeater {
                model: ag.templates
                Card {
                    required property var modelData
                    width: (scr.innerWidth - 24) / 3
                    height: 92
                    RowLayout {
                        anchors.fill: parent
                        anchors.margins: 14
                        spacing: 12
                        Rectangle { Layout.alignment: Qt.AlignTop; width: 40; height: 40; radius: 12; color: modelData.color; Icon { anchors.centerIn: parent; name: modelData.icon; color: "#ffffff" } }
                        Column {
                            Layout.fillWidth: true
                            spacing: 2
                            Txt { text: modelData.title; font.weight: Font.DemiBold }
                            Txt { width: parent.width; text: modelData.hint; color: Theme.text2; font.pixelSize: Theme.tXs; lines: 2 }
                        }
                    }
                    Press { onClicked: { ag.draft = modelData; titleIn.text = ""; goalIn.text = modelData.goal; goalIn.forceActiveFocus(); goalIn.cursorPosition = goalIn.text.length; } }
                }
            }
        }
        SectionHead { title: "Running · " + ag.active.length }
        Grid {
            visible: ag.active.length > 0
            width: parent.width
            columns: 2
            spacing: 12
            Repeater { model: ag.active; SessionCard { required property var modelData; session: modelData; width: (scr.innerWidth - 12) / 2; MouseArea { anchors.fill: parent; onClicked: ag.openId = modelData.id } } }
        }
        Empty { visible: !ag.active.length; icon: "sessions"; text: "No agents running. Pick a template above, or ask Orbit." }
        SectionHead { visible: ag.past.length > 0; title: "Finished" }
        Grid {
            visible: ag.past.length > 0
            width: parent.width
            columns: 2
            spacing: 12
            Repeater { model: ag.past; SessionCard { required property var modelData; session: modelData; compact: true; width: (scr.innerWidth - 12) / 2; MouseArea { anchors.fill: parent; onClicked: ag.openId = modelData.id } } }
        }
    }

    Loader {
        anchors.fill: parent
        active: ag.openId !== ""
        sourceComponent: Component { SessionDetail { sessionId: ag.openId; backAction: function () { ag.openId = ""; } } }
    }

    Sheet {
        visible: !!ag.draft
        title: ag.draft ? "New agent · " + ag.draft.title : ""
        onClosed: ag.draft = null
        Field { label: "Title"; Input { id: titleIn; placeholderText: "Short name for the card" } }
        Field { label: "Goal"; Area { id: goalIn; rows: 5; placeholderText: "What should it do? Inputs, constraints, what done looks like." } }
        Txt { width: parent.width; text: "Starts now (owner). Members' sessions wait in Approvals. Spend shows on the card."; color: Theme.text3; font.pixelSize: Theme.tXs }
        Btn { width: parent.width; kind: "primary"; icon: "play"; text: ag.busy ? "Starting…" : "Start agent"; enabled: !ag.busy && titleIn.text.trim() !== "" && goalIn.text.trim() !== ""; onClicked: ag.start() }
    }
}
