import QtQuick
import QtQuick.Layouts
import Orbit
import "../js/labels.js" as L
import "../js/time.js" as T

// A command: its steps, the streamed answer, approvals it prepared and the agent it started.
Sheet {
    id: cs
    property string commandId
    side: true
    readonly property var cmd: Store.resolveCommand(commandId)
    readonly property bool running: L.isRunning(cmd)
    readonly property bool failed: !!cmd && cmd.state === "error" && cmd.id.indexOf("tmp-") === 0
    readonly property var approvals: cmd ? cmd.approvalIds.map(function (a) { return Store.approvals_[a]; }).filter(Boolean) : []
    readonly property var session: cmd && cmd.sessionId ? Store.sessions_[cmd.sessionId] : undefined
    readonly property var stepIcon: ({ thought: "spark", tool: "bolt", result: "check", text: "info", error: "alert" })
    onClosed: Store.back("/")

    // Once the hub acks an optimistic command, point the route at the real id.
    readonly property string realId: Store.aliases[commandId] || ""
    onRealIdChanged: Qt.callLater(follow)
    function follow() { if (cs.realId && Store.commands_[cs.realId] && cs.commandId !== cs.realId) Store.go("/commands/" + cs.realId, true); }
    Connections {
        target: Store
        function onCommands_Changed() { Qt.callLater(cs.follow); }
    }

    header: Component {
        Column {
            spacing: 6
            Row {
                spacing: 10
                Pill { text: cs.cmd ? L.COMMAND_LABEL[cs.cmd.state] : "Loading"; tone: cs.cmd ? L.COMMAND_TONE[cs.cmd.state] : ""; dot: cs.running; pulse: cs.running }
                MonoLabel { visible: !!cs.cmd; text: cs.cmd ? T.fmtTime(cs.cmd.createdAt) : ""; anchors.verticalCenter: parent.verticalCenter }
            }
            Txt { width: parent.width; text: cs.cmd ? cs.cmd.text : "…"; font.pixelSize: Theme.tLg; font.weight: Font.Medium; font.letterSpacing: -0.4; lines: 4 }
        }
    }

    Empty { visible: !cs.cmd; bare: true; text: "This command is no longer available." }

    Column {
        visible: !!cs.cmd && cs.cmd.steps.length > 0
        width: parent.width
        spacing: 8
        Repeater {
            model: cs.cmd ? cs.cmd.steps : []
            RowLayout {
                required property var modelData
                width: parent.width
                spacing: 10
                Rectangle {
                    Layout.alignment: Qt.AlignTop
                    width: 24; height: 24; radius: 12
                    color: modelData.kind === "error" ? Theme.urgentSoft : modelData.kind === "result" ? Theme.accentSoft : Theme.strongSoft
                    Icon { anchors.centerIn: parent; name: cs.stepIcon[modelData.kind] || "info"; size: 14; stroke: 2; color: modelData.kind === "error" ? Theme.urgent : modelData.kind === "result" ? Theme.accent : Theme.strong }
                }
                Column {
                    Layout.fillWidth: true
                    spacing: 2
                    Txt { width: parent.width; text: modelData.label; font.pixelSize: Theme.tSm + 1; color: Theme.text }
                    Txt { visible: !!modelData.detail; width: parent.width; text: modelData.detail || ""; lines: 2; font.pixelSize: Theme.tXs + 1; color: Theme.text2 }
                }
            }
        }
    }

    DotLoader { visible: !!cs.cmd && cs.running && !cs.cmd.steps.length; size: 8 }

    Text {
        visible: !!cs.cmd && !!cs.cmd.answer
        width: parent.width
        text: cs.cmd ? cs.cmd.answer : ""
        textFormat: Text.MarkdownText
        wrapMode: Text.Wrap
        color: Theme.text
        linkColor: Theme.accent
        font.family: Theme.sans
        font.pixelSize: Theme.tBase
        lineHeight: 1.15
    }

    Btn { visible: cs.failed; kind: "primary"; small: true; icon: "refresh"; text: "Retry"; onClicked: Store.go("/commands/" + Store.retryCommand(cs.cmd), true) }

    Column {
        visible: cs.approvals.length > 0
        width: parent.width
        spacing: 10
        SectionHead { title: "Waiting for you" }
        Repeater { model: cs.approvals; ApprovalCard { required property var modelData; approval: modelData } }
    }

    Card {
        visible: !!cs.session
        width: parent.width
        implicitHeight: 68
        RowLayout {
            anchors.fill: parent
            anchors.leftMargin: 18
            anchors.rightMargin: 14
            spacing: 12
            Icon { name: "sessions"; color: Theme.strong }
            Column {
                Layout.fillWidth: true
                spacing: 2
                Txt { width: parent.width; text: cs.session ? cs.session.title : ""; lines: 1; font.weight: Font.Medium }
                Txt { width: parent.width; text: cs.session ? ((cs.session.recent || []).slice(-1)[0] || cs.session.goal) : ""; lines: 1; color: Theme.text2; font.pixelSize: Theme.tXs; font.family: Theme.mono }
            }
            Icon { name: "chevron"; size: 18; color: Theme.text3 }
        }
        Press { onClicked: Store.go("/sessions/" + cs.session.id) }
    }

    Btn {
        visible: !!cs.cmd && cs.running && cs.cmd.id.indexOf("tmp-") !== 0
        kind: "ghost"; small: true; icon: "stop"; text: "Stop"
        onClicked: Store.api("POST", "/command/" + cs.cmd.id + "/cancel").then(function (res) { if (res && res.id) Store.put("commands", res); }, function (e) { Store.toast("urgent", e.message); })
    }
}
