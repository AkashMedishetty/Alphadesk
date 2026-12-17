import QtQuick
import QtQuick.Layouts
import Orbit
import "../js/labels.js" as L
import "../js/time.js" as T

// client/src/components/ApprovalCard.svelte — compact (lists) or full (review).
Item {
    id: ap
    property var approval
    property string mode: "compact"
    readonly property bool destructive: !!L.DESTRUCTIVE[approval.kind]
    readonly property bool pending: approval.state === "pending"
    readonly property bool offline: Store.conn !== "live"
    readonly property bool hasEditable: approval.editableText !== undefined && approval.editableText !== null
    property var edited: null
    readonly property string text: edited !== null ? edited : (approval.editableText || "")
    property bool confirming: false
    property bool busy: false
    width: parent ? parent.width : 0
    implicitHeight: mode === "compact" ? compact.implicitHeight : full.implicitHeight

    readonly property var details: {
        var p = approval.payload || {};
        var out = [];
        ["to", "subject", "command", "deviceName", "title", "start", "end", "url"].forEach(function (k) { if (typeof p[k] === "string" && p[k]) out.push([k, p[k]]); });
        var args = p.args && typeof p.args === "object" ? p.args : {};
        ["command", "url", "text"].forEach(function (k) {
            if (typeof args[k] === "string" && args[k] && !out.some(function (x) { return x[0] === k; })) out.push([k, args[k]]);
        });
        if (typeof p.deviceId === "string") { var d = Store.devices_[p.deviceId]; if (d) out.push(["device", d.name]); }
        return out;
    }

    Timer { id: confirmTimer; interval: 4000; onTriggered: ap.confirming = false }

    function act(decision) {
        if (decision === "approve" && destructive && !confirming) { confirming = true; confirmTimer.restart(); return; }
        confirming = false;
        busy = true;
        Store.decide(approval, decision, hasEditable ? text : undefined).then(function () { ap.busy = false; ap.edited = null; });
    }

    // ── compact ──
    Card {
        id: compact
        visible: ap.mode === "compact"
        width: parent.width
        opacity: ap.pending ? 1 : 0.75
        implicitHeight: cc.implicitHeight + 28
        Column {
            id: cc
            x: 14; y: 14
            width: compact.width - 28
            spacing: 12
            RowLayout {
                width: parent.width
                spacing: 12
                Rectangle {
                    Layout.alignment: Qt.AlignTop
                    width: 34; height: 34; radius: 10; color: Theme.accentSoft
                    Icon { anchors.centerIn: parent; name: L.APPROVAL_ICON[ap.approval.kind] || "approvals"; size: 18; color: Theme.accent }
                }
                Column {
                    Layout.fillWidth: true
                    spacing: 2
                    Txt { width: parent.width; text: ap.approval.title; lines: 1; font.weight: Font.DemiBold }
                    Txt { width: parent.width; text: ap.approval.editableText || ap.approval.summary; lines: 2; color: Theme.text2; font.pixelSize: Theme.tSm }
                }
            }
            Row {
                visible: ap.pending
                width: parent.width
                spacing: 8
                Btn {
                    visible: ap.destructive || ap.approval.kind === "agent_session"
                    width: parent.width; small: true; text: "Review"
                    onClicked: Store.go("/approvals/" + ap.approval.id)
                }
                Btn {
                    id: rej
                    visible: !(ap.destructive || ap.approval.kind === "agent_session")
                    small: true; kind: "ghost"; text: "Reject"
                    enabled: !ap.busy && !ap.offline
                    onClicked: ap.act("reject")
                }
                Btn {
                    visible: rej.visible
                    width: parent.width - rej.width - 8
                    small: true; kind: "primary"; icon: "check"; iconStroke: 2.2
                    text: L.APPROVAL_VERB[ap.approval.kind] || "Approve"
                    enabled: !ap.busy && !ap.offline
                    onClicked: ap.act("approve")
                }
            }
            Pill { visible: !ap.pending; text: ap.approval.state; tone: L.APPROVAL_STATE_TONE[ap.approval.state] || "" }
        }
        MouseArea {
            width: parent.width
            height: cc.children[0].height + 14
            onClicked: Store.go("/approvals/" + ap.approval.id)
        }
    }

    // ── full ──
    Column {
        id: full
        visible: ap.mode === "full"
        width: parent.width
        spacing: Theme.s5
        RowLayout {
            width: parent.width
            spacing: 14
            Rectangle {
                Layout.alignment: Qt.AlignTop
                width: 44; height: 44; radius: 12; color: Theme.accentSoft
                Icon { anchors.centerIn: parent; name: L.APPROVAL_ICON[ap.approval.kind] || "approvals"; size: 22; color: Theme.accent }
            }
            Column {
                Layout.fillWidth: true
                spacing: 4
                Txt { width: parent.width; text: ap.approval.title; font.pixelSize: Theme.tLg + 2; font.weight: Font.DemiBold; lines: 3 }
                Txt { width: parent.width; text: "Requested by " + ap.approval.requestedBy + " · " + T.relative(ap.approval.createdAt, Store.now); color: Theme.text3; font.pixelSize: Theme.tSm }
            }
            Pill { Layout.alignment: Qt.AlignTop; text: ap.approval.state; tone: L.APPROVAL_STATE_TONE[ap.approval.state] || "" }
        }
        Card {
            width: parent.width
            implicitHeight: prev.implicitHeight + 32
            Column {
                id: prev
                x: 16; y: 16
                width: parent.width - 32
                spacing: 10
                Txt { text: "WHAT WILL HAPPEN"; color: Theme.text3; font.pixelSize: Theme.tXs; font.weight: Font.DemiBold; font.letterSpacing: 1 }
                Txt { width: parent.width; text: ap.approval.summary; lineHeight: 1.15 }
                Grid {
                    visible: ap.details.length > 0
                    columns: 2
                    columnSpacing: 16
                    rowSpacing: 6
                    Repeater {
                        model: ap.details.length * 2
                        Txt {
                            required property int index
                            readonly property var pair: ap.details[Math.floor(index / 2)]
                            text: index % 2 === 0 ? pair[0] : pair[1]
                            color: index % 2 === 0 ? Theme.text3 : Theme.text
                            font.pixelSize: index % 2 === 0 ? Theme.tXs : Theme.tSm
                            font.family: index % 2 === 1 && pair[0] === "command" ? Theme.mono : Qt.application.font.family
                            width: index % 2 === 0 ? 90 : prev.width - 106
                        }
                    }
                }
            }
        }
        Field {
            visible: ap.hasEditable
            label: ap.pending ? (ap.approval.kind === "run_on_device" ? "Exactly what will be sent — edit before approving" : "Message — edit before sending")
                              : (ap.approval.kind === "run_on_device" ? "Sent" : "Message")
            Area {
                visible: ap.pending
                rows: 6
                text: ap.text
                onTextChanged: ap.edited = (text === (ap.approval.editableText || "")) ? null : text
            }
            Card {
                visible: !ap.pending
                implicitHeight: sentTxt.implicitHeight + 24
                Txt { id: sentTxt; x: 14; y: 12; width: parent.width - 28; text: ap.approval.editableText || "" }
            }
        }
        Txt {
            visible: ap.pending && ap.edited !== null && ap.edited !== ap.approval.editableText
            text: "Reset to draft"
            color: Theme.accent
            font.pixelSize: Theme.tSm
            MouseArea { anchors.fill: parent; anchors.margins: -10; onClicked: ap.edited = null }
        }
        Rectangle {
            visible: !!ap.approval.result
            width: parent.width
            height: resTxt.implicitHeight + 16
            radius: Theme.rSm
            color: ap.approval.state === "failed" ? Theme.urgentSoft : Theme.successSoft
            Txt { id: resTxt; x: 12; y: 8; width: parent.width - 24; text: ap.approval.result || ""; color: ap.approval.state === "failed" ? Theme.urgent : Theme.success; font.pixelSize: Theme.tSm }
        }
        Item {
            visible: !!ap.approval.commandId
            width: cmdRow.implicitWidth
            height: 24
            Row {
                id: cmdRow
                spacing: 8
                Icon { name: "spark"; size: 16; color: Theme.accent }
                Txt { text: "View the command that prepared this"; color: Theme.accent; font.pixelSize: Theme.tSm }
            }
            Press { onClicked: Store.go("/commands/" + ap.approval.commandId) }
        }
        Row {
            visible: ap.pending
            width: parent.width
            spacing: 10
            Btn {
                id: rejFull
                text: "Reject"; icon: "x"
                enabled: !ap.busy && !ap.offline
                onClicked: ap.act("reject")
            }
            Btn {
                width: parent.width - rejFull.width - 10
                kind: ap.destructive ? "danger" : (ap.confirming ? "" : "primary")
                icon: ap.destructive ? "alert" : "check"
                iconStroke: 2.2
                text: ap.confirming ? "Tap again to confirm" : (L.APPROVAL_VERB[ap.approval.kind] || "Approve")
                enabled: !ap.busy && !ap.offline && !(ap.hasEditable && !ap.text.trim())
                onClicked: ap.act("approve")
            }
        }
        Txt { visible: ap.pending && ap.offline; text: "Reconnect to decide"; color: Theme.text3; font.pixelSize: Theme.tXs }
    }
}
