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
        { icon: "search", title: "Research", goal: "Research ", hint: "a topic, venue, vendor or market — with sources" },
        { icon: "spark", title: "Simulate", goal: "Run a simulation of ", hint: "guest flow, queues, budgets, seating" },
        { icon: "terminal", title: "Build & test", goal: "Build and test ", hint: "a script, page or automation on your Mac" },
        { icon: "edit", title: "Draft", goal: "Draft ", hint: "proposals, run-sheets, emails, briefs" },
        { icon: "events", title: "Plan an event", goal: "Plan ", hint: "timeline, vendors, budget, risks" },
        { icon: "wallet", title: "Budget check", goal: "Check the budget for ", hint: "spend vs plan, what to cut" }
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
        ScreenHead { title: "Agents"; Item { width: runP.width; height: 44; Pill { id: runP; text: Store.liveSessions.length + " running"; tone: Store.liveSessions.length ? "accent" : ""; dot: Store.liveSessions.length > 0; pulse: true; anchors.verticalCenter: parent.verticalCenter } } }
        SectionHead { title: "Start an agent" }
        Grid {
            id: tpl
            width: parent.width
            columns: scr.innerWidth >= 700 ? 3 : scr.innerWidth >= 420 ? 2 : 1
            spacing: 10
            Repeater {
                model: ag.templates
                Card {
                    required property var modelData
                    width: (scr.innerWidth - (tpl.columns - 1) * 10) / tpl.columns
                    height: 88
                    RowLayout {
                        anchors.fill: parent
                        anchors.leftMargin: 16
                        anchors.rightMargin: 14
                        spacing: 14
                        Rectangle { width: 40; height: 40; radius: 20; color: Theme.strongSoft; Icon { anchors.centerIn: parent; name: modelData.icon; size: 19; color: Theme.strong } }
                        Column {
                            Layout.fillWidth: true
                            spacing: 3
                            Txt { text: modelData.title; font.weight: Font.Medium }
                            Txt { width: parent.width; text: modelData.hint; color: Theme.text2; font.pixelSize: Theme.tXs + 1; lines: 2 }
                        }
                    }
                    Press { onClicked: { ag.draft = modelData; titleIn.text = ""; goalIn.text = modelData.goal; goalIn.forceActiveFocus(); goalIn.cursorPosition = goalIn.text.length; } }
                }
            }
        }
        SectionHead { title: "Running · " + ag.active.length }
        Grid {
            id: runG
            visible: ag.active.length > 0
            width: parent.width
            columns: scr.innerWidth >= 560 ? 2 : 1
            spacing: 10
            Repeater { model: ag.active; SessionCard { required property var modelData; session: modelData; width: (scr.innerWidth - (runG.columns - 1) * 10) / runG.columns; MouseArea { anchors.fill: parent; onClicked: ag.openId = modelData.id } } }
        }
        Empty { visible: !ag.active.length; icon: "sessions"; text: "No agents running. Pick a template above, or ask Orbit." }
        SectionHead { visible: ag.past.length > 0; title: "Finished" }
        Grid {
            id: pastG
            visible: ag.past.length > 0
            width: parent.width
            columns: scr.innerWidth >= 560 ? 2 : 1
            spacing: 10
            Repeater { model: ag.past; SessionCard { required property var modelData; session: modelData; compact: true; width: (scr.innerWidth - (pastG.columns - 1) * 10) / pastG.columns; MouseArea { anchors.fill: parent; onClicked: ag.openId = modelData.id } } }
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
        Txt { width: parent.width; text: "Starts now for the owner. Members’ sessions wait in Approvals. Spend shows on the card."; color: Theme.text2; font.pixelSize: Theme.tSm }
        Btn { width: parent.width; kind: "primary"; icon: "play"; text: ag.busy ? "Starting" : "Start agent"; enabled: !ag.busy && titleIn.text.trim() !== "" && goalIn.text.trim() !== ""; onClicked: ag.start() }
    }
}
