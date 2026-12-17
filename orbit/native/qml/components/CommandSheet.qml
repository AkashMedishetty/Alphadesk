import QtQuick
import QtQuick.Layouts
import Orbit
import "../js/labels.js" as L
import "../js/time.js" as T

// A command's steps, streamed answer, approvals and agent session (CommandSheet.svelte).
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
                Txt { visible: !!cs.cmd; text: cs.cmd ? T.fmtTime(cs.cmd.createdAt) : ""; color: Theme.text3; font.pixelSize: Theme.tXs; anchors.verticalCenter: parent.verticalCenter }
            }
            Txt { width: parent.width; text: cs.cmd ? cs.cmd.text : "…"; font.pixelSize: Theme.tLg; font.weight: Font.DemiBold; lines: 4 }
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
                    color: modelData.kind === "error" ? Theme.urgentSoft : modelData.kind === "result" ? Theme.successSoft : Theme.surface3
                    Icon { anchors.centerIn: parent; name: cs.stepIcon[modelData.kind] || "info"; size: 14; stroke: 2; color: modelData.kind === "error" ? Theme.urgent : modelData.kind === "result" ? Theme.success : Theme.text2 }
                }
                Column {
                    Layout.fillWidth: true
                    spacing: 2
                    Txt { width: parent.width; text: modelData.label; font.pixelSize: Theme.tSm; color: Theme.text }
                    Txt { visible: !!modelData.detail; width: parent.width; text: modelData.detail || ""; lines: 2; font.pixelSize: Theme.tXs; color: Theme.text3 }
                }
            }
        }
    }

    Row {
        visible: !!cs.cmd && cs.running && !cs.cmd.steps.length
        spacing: 6
        Repeater {
            model: 3
            Rectangle {
                required property int index
                width: 40; height: 6; radius: 3; color: Theme.accentSoft
                SequentialAnimation on opacity { loops: Animation.Infinite; PauseAnimation { duration: index * 150 } NumberAnimation { to: 0.3; duration: 500 } NumberAnimation { to: 1; duration: 500 } }
            }
        }
    }

    Text {
        visible: !!cs.cmd && !!cs.cmd.answer
        width: parent.width
        text: cs.cmd ? cs.cmd.answer : ""
        textFormat: Text.MarkdownText
        wrapMode: Text.Wrap
        color: Theme.text
        linkColor: Theme.accent
        font.pixelSize: Theme.tBase
        lineHeight: 1.2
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
        implicitHeight: 64
        RowLayout {
            anchors.fill: parent
            anchors.margins: 14
            spacing: 12
            Icon { name: "sessions"; color: Theme.accent }
            Column {
                Layout.fillWidth: true
                Txt { width: parent.width; text: cs.session ? cs.session.title : ""; lines: 1; font.weight: Font.DemiBold }
                Txt { width: parent.width; text: cs.session ? ((cs.session.recent || []).slice(-1)[0] || cs.session.goal) : ""; lines: 1; color: Theme.text3; font.pixelSize: Theme.tSm }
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
