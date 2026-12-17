import QtQuick
import QtQuick.Controls.Basic
import Orbit
import "../js/labels.js" as L
import "../js/time.js" as T

// Right-hand "Live" column on wide screens (client/src/components/LiveColumn.svelte).
Rectangle {
    id: lc
    color: Theme.bg2
    readonly property var approvals: Store.pendingApprovals.slice(0, 4)
    readonly property var sessions: Store.sessions.filter(function (s) { return s.state !== "done" && s.state !== "stopped"; }).slice(0, 4)
    readonly property var commands: Store.commands.slice(0, 4)
    Rectangle { width: 1; height: parent.height; color: Theme.line }
    Flickable {
        anchors.fill: parent
        anchors.margins: 18
        contentHeight: col.implicitHeight
        clip: true
        boundsBehavior: Flickable.StopAtBounds
        Column {
            id: col
            width: parent.width
            spacing: 22
            Row {
                spacing: 8
                Txt { text: "Live"; font.pixelSize: Theme.tMd; font.weight: Font.DemiBold }
                Pill { visible: Store.mockAI; text: "Demo AI"; tone: "accent" }
                ConnPill { }
            }
            Column {
                visible: Store.section !== "approvals"
                width: parent.width
                spacing: 10
                SectionHead { title: "Needs approval" + (Store.pendingApprovals.length ? " · " + Store.pendingApprovals.length : ""); link: Store.pendingApprovals.length > lc.approvals.length ? "All" : ""; onLinkClicked: Store.go("/approvals") }
                Repeater { model: lc.approvals; ApprovalCard { required property var modelData; approval: modelData } }
                Txt { visible: !lc.approvals.length; text: "Nothing waiting on you"; color: Theme.text3; font.pixelSize: Theme.tSm }
            }
            Column {
                width: parent.width
                spacing: 10
                SectionHead { title: "Agents"; link: "All"; onLinkClicked: Store.go("/sessions") }
                Repeater { model: lc.sessions; SessionCard { required property var modelData; session: modelData; compact: true; width: col.width } }
                Txt { visible: !lc.sessions.length; text: "No agents running"; color: Theme.text3; font.pixelSize: Theme.tSm }
            }
            Column {
                visible: lc.commands.length > 0
                width: parent.width
                spacing: 6
                SectionHead { title: "Recent commands" }
                Repeater {
                    model: lc.commands
                    Item {
                        required property var modelData
                        width: col.width
                        height: 36
                        Dot { anchors.verticalCenter: parent.verticalCenter; tone: L.isRunning(modelData) ? "accent" : modelData.state === "waiting_approval" ? "warn" : modelData.state === "done" ? "live" : modelData.state === "error" ? "urgent" : ""; pulse: L.isRunning(modelData) }
                        Txt { x: 16; width: parent.width - 100; anchors.verticalCenter: parent.verticalCenter; text: modelData.text; lines: 1; font.pixelSize: Theme.tSm }
                        Txt { anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter; text: L.isRunning(modelData) ? L.COMMAND_LABEL[modelData.state] : T.relative(modelData.createdAt, Store.now); color: Theme.text3; font.pixelSize: Theme.tXs }
                        MouseArea { anchors.fill: parent; onClicked: Store.go("/commands/" + modelData.id) }
                    }
                }
            }
        }
    }
}
