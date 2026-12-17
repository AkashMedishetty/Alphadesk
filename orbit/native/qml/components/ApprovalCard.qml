import QtQuick
import QtQuick.Layouts
import Orbit
import "../js/labels.js" as L
import "../js/time.js" as T

// An approval: compact (lists) or full (review). Orbit prepares; nothing goes out until you approve.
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
        implicitHeight: cc.implicitHeight + 32
        Column {
            id: cc
            x: 16; y: 16
            width: compact.width - 32
            spacing: 12
            RowLayout {
                width: parent.width
                spacing: 12
                Rectangle {
                    Layout.alignment: Qt.AlignTop
                    width: 36; height: 36; radius: 18; color: Theme.strongSoft
                    Icon { anchors.centerIn: parent; name: L.APPROVAL_ICON[ap.approval.kind] || "approvals"; size: 18; color: Theme.strong }
                }
                Column {
                    Layout.fillWidth: true
                    spacing: 3
                    Txt { width: parent.width; text: ap.approval.title; lines: 1; font.weight: Font.Medium }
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
                    small: true; text: "Reject"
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
                width: 44; height: 44; radius: 22; color: Theme.strongSoft
                Icon { anchors.centerIn: parent; name: L.APPROVAL_ICON[ap.approval.kind] || "approvals"; size: 21; color: Theme.strong }
            }
            Column {
                Layout.fillWidth: true
                spacing: 6
                Txt { width: parent.width; text: ap.approval.title; font.pixelSize: Theme.tLg + 2; font.weight: Font.Medium; font.letterSpacing: -0.5; lines: 3 }
                MonoLabel { width: parent.width; text: "Requested by " + ap.approval.requestedBy + " · " + T.relative(ap.approval.createdAt, Store.now) }
            }
            Pill { Layout.alignment: Qt.AlignTop; text: ap.approval.state; tone: L.APPROVAL_STATE_TONE[ap.approval.state] || "" }
        }
        Card {
            width: parent.width
            implicitHeight: prev.implicitHeight + 36
            Column {
                id: prev
                x: 18; y: 18
                width: parent.width - 36
                spacing: 12
                MonoLabel { text: "What will happen" }
                Txt { width: parent.width; text: ap.approval.summary; lineHeight: 1.15 }
                Column {
                    visible: ap.details.length > 0
                    width: parent.width
                    spacing: 8
                    Repeater {
                        model: ap.details
                        Row {
                            required property var modelData
                            width: prev.width
                            spacing: 14
                            MonoLabel { width: 84; text: modelData[0]; anchors.baseline: val.baseline }
                            Txt {
                                id: val
                                width: parent.width - 98
                                text: modelData[1]
                                lines: 3
                                font.pixelSize: Theme.tSm + 1
                                font.family: modelData[0] === "command" ? Theme.mono : Theme.sans
                            }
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
                implicitHeight: sentTxt.implicitHeight + 28
                Txt { id: sentTxt; x: 16; y: 14; width: parent.width - 32; text: ap.approval.editableText || "" }
            }
        }
        Txt {
            visible: ap.pending && ap.edited !== null && ap.edited !== ap.approval.editableText
            text: "Reset to draft"
            color: Theme.accent
            font.pixelSize: Theme.tSm + 1
            MouseArea { anchors.fill: parent; anchors.margins: -10; onClicked: ap.edited = null }
        }
        Rectangle {
            visible: !!ap.approval.result
            width: parent.width
            height: resTxt.implicitHeight + 22
            radius: Math.min(height / 2, Theme.r)
            color: ap.approval.state === "failed" ? Theme.urgentSoft : Theme.successSoft
            Dot { x: 16; y: 18 - 4; tone: ap.approval.state === "failed" ? "urgent" : "success" }
            Txt { id: resTxt; x: 34; y: 11; width: parent.width - 50; text: ap.approval.result || ""; color: ap.approval.state === "failed" ? Theme.urgent : Theme.success; font.pixelSize: Theme.tSm + 1 }
        }
        Item {
            visible: !!ap.approval.commandId
            width: cmdRow.implicitWidth
            height: 24
            Row {
                id: cmdRow
                spacing: 8
                Dot { tone: "accent"; anchors.verticalCenter: parent.verticalCenter }
                Txt { text: "The command that prepared this →"; color: Theme.accent; font.pixelSize: Theme.tSm + 1; anchors.verticalCenter: parent.verticalCenter }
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
        MonoLabel { visible: ap.pending && ap.offline; text: "Reconnect to decide"; color: Theme.warn }
    }
}
