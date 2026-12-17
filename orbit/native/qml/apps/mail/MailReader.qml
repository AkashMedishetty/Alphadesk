import QtQuick
import QtQuick.Layouts
import Orbit
import "../../js/labels.js" as L
import "../../js/mail.js" as M
import "../../js/time.js" as T

// The reading pane: a conversation (older messages folded), a single folder message, or a mail
// approval. Replies, forwards and Orbit's drafts end up as approvals shown right here.
Item {
    id: rd
    property var app
    readonly property var sel: app.selected
    readonly property var thread: sel && sel.kind === "thread"
        ? app.emailMsgs.filter(function (m) { return m.threadKey === sel.key; }).sort(function (a, b) { return Date.parse(a.receivedAt) - Date.parse(b.receivedAt); })
        : []
    readonly property var latest: thread.length ? thread[thread.length - 1] : undefined
    readonly property var lastIn: { for (var i = thread.length - 1; i >= 0; i--) if (thread[i].direction === "in") return thread[i]; return undefined; }
    readonly property var draft: {
        for (var i = thread.length - 1; i >= 0; i--) {
            var a = thread[i].draftApprovalId ? Store.approvals_[thread[i].draftApprovalId] : undefined;
            if (a && (a.state === "pending" || a.state === "failed")) return a;
        }
        return undefined;
    }
    readonly property var approval: sel && sel.kind === "approval" ? Store.approvals_[sel.id] : undefined
    readonly property var refFull: sel && sel.kind === "ref" ? app.cache[sel.ref] : undefined
    readonly property var refMsg: refFull && !refFull.loading && !refFull.error ? {
        id: sel.ref, from: M.fmt(refFull.from), to: (refFull.to || []).map(M.fmt).join(", "), cc: (refFull.cc || []).map(M.fmt).join(", "),
        subject: refFull.subject, receivedAt: refFull.date, body: refFull.text, direction: refFull.direction, read: true
    } : undefined
    readonly property var event: { for (var i = 0; i < thread.length; i++) if (thread[i].eventId) return Store.events_[thread[i].eventId]; return undefined; }
    readonly property var others: {
        var seen = {}, out = [];
        thread.forEach(function (m) {
            M.splitAddrs([m.from, m.to, m.cc].join(", ")).forEach(function (a) { var k = M.addrOf(a); if (k && k !== app.own && !seen[k]) { seen[k] = true; out.push(a); } });
        });
        return out;
    }
    property var expanded: ({})
    property var wasUnread: ({})
    readonly property bool narrow: !app.wide

    onSelChanged: {
        expanded = {};
        var u = {};
        thread.forEach(function (m) { if (!m.read && m.direction === "in") u[m.id] = true; });
        wasUnread = u;
        flick.contentY = 0;
        if (sel && sel.kind === "ref") app.load(sel.ref);
    }
    // Opening a conversation marks its mail read (the hub mirrors it to the server).
    onThreadChanged: if (sel && sel.kind === "thread" && visible) {
        var ids = thread.filter(function (m) { return m.direction === "in" && !m.read; }).map(function (m) { return m.id; });
        if (ids.length) Qt.callLater(function () { Store.markRead(ids); });
    }

    function isOpen(m) {
        if (expanded[m.id] !== undefined) return expanded[m.id];
        return (!!latest && m.id === latest.id) || !!wasUnread[m.id] || thread.length <= 2;
    }
    function toggle(m) { var e = Object.assign({}, expanded); e[m.id] = !isOpen(m); expanded = e; }
    function composeFromLatest(mode) {
        var src = mode === "forward" ? latest : (lastIn || latest);
        if (src) app.openCompose(mode, src, app.cache[src.id]);
    }

    Empty {
        visible: !rd.sel
        anchors.centerIn: parent
        width: Math.min(360, parent.width - 48)
        bare: true
        icon: "mail"
        text: "Select a conversation to read it."
    }

    Flickable {
        id: flick
        visible: !!rd.sel
        anchors.fill: parent
        clip: true
        contentWidth: width
        contentHeight: body.implicitHeight + 56
        boundsBehavior: Flickable.StopAtBounds
        flickDeceleration: 2400
        Column {
            id: body
            readonly property int pad: rd.width >= 560 ? Theme.s7 : Theme.s4
            x: pad
            y: rd.narrow ? 10 : 22
            width: Math.min(820, rd.width - 2 * pad)
            spacing: Theme.s4

            // ── head ──
            RowLayout {
                width: parent.width
                spacing: Theme.s2
                Btn { visible: rd.narrow; kind: "ghost"; icon: "back"; iconSize: 22; Layout.alignment: Qt.AlignTop; onClicked: rd.app.selected = null }
                Column {
                    Layout.fillWidth: true
                    spacing: 6
                    Txt {
                        width: parent.width
                        lines: 3
                        font.pixelSize: rd.width >= 560 ? 26 : 22
                        font.weight: Font.Medium
                        font.letterSpacing: -0.6
                        text: rd.latest ? (rd.latest.subject || "(no subject)")
                            : rd.approval ? (rd.approval.payload.subject || rd.approval.title)
                            : rd.refFull && rd.refFull.subject !== undefined ? (rd.refFull.subject || "(no subject)") : ""
                    }
                    Flow {
                        width: parent.width
                        spacing: 6
                        MonoLabel {
                            visible: rd.thread.length > 0
                            text: rd.thread.length + (rd.thread.length === 1 ? " message" : " messages") + (rd.others.length ? " · " + rd.others.length + (rd.others.length === 1 ? " person" : " people") : "")
                            height: 24; verticalAlignment: Text.AlignVCenter
                        }
                        Pill { visible: !!rd.event; text: rd.event ? rd.event.title : ""; icon: "events"; tone: "strong" }
                        Pill {
                            readonly property string tri: { for (var i = rd.thread.length - 1; i >= 0; i--) if (rd.thread[i].triage) return rd.thread[i].triage; return ""; }
                            visible: tri !== "" && tri !== "fyi"
                            text: L.TRIAGE_LABEL[tri] || ""
                            tone: L.TRIAGE_TONE[tri] || ""
                        }
                        MonoLabel { visible: !!rd.refMsg; text: rd.refMsg ? rd.refFull.folder || "" : ""; height: 24; verticalAlignment: Text.AlignVCenter }
                    }
                }
            }

            // ── actions ──
            Flow {
                visible: rd.app.configured && (!!rd.latest || !!rd.refMsg)
                width: parent.width
                spacing: 8
                Btn { icon: "reply"; text: "Reply"; onClicked: rd.latest ? rd.composeFromLatest("reply") : rd.app.openCompose("reply", rd.refMsg, rd.refFull) }
                Btn { visible: rd.others.length > 1; icon: "replyall"; text: "Reply all"; onClicked: rd.composeFromLatest("replyAll") }
                Btn { icon: "forward"; text: "Forward"; onClicked: rd.latest ? rd.composeFromLatest("forward") : rd.app.openCompose("forward", rd.refMsg, rd.refFull) }
                Btn {
                    visible: !!rd.refMsg && !!rd.app.status && !!rd.app.status.folders && rd.refFull.folder === rd.app.status.folders.drafts
                    icon: "edit"; text: "Use as new message"
                    onClicked: rd.app.openCompose("new", { to: rd.refMsg.to, subject: rd.refMsg.subject, body: rd.refMsg.body })
                }
                Btn { visible: !!rd.lastIn && !rd.draft; kind: "ghost"; icon: "spark"; text: "Draft a reply with Orbit"; onClicked: rd.app.draftWithOrbit({ msgs: rd.thread }) }
            }

            // ── conversation ──
            Repeater {
                model: rd.thread
                MessageCard {
                    required property var modelData
                    width: body.width
                    msg: modelData
                    cacheKey: modelData.id
                    open: rd.isOpen(modelData)
                    onToggled: rd.toggle(modelData)
                }
            }

            // ── a folder message (Drafts, Archive…) ──
            Loader {
                active: !!rd.sel && rd.sel.kind === "ref"
                width: body.width
                sourceComponent: Component {
                    Column {
                        width: body.width
                        spacing: 12
                        DotLoader { visible: !!rd.refFull && !!rd.refFull.loading; anchors.horizontalCenter: parent.horizontalCenter }
                        Txt { visible: !!rd.refFull && !!rd.refFull.error; width: parent.width; color: Theme.urgent; text: rd.refFull && rd.refFull.error ? rd.refFull.error : "" }
                        MessageCard { visible: !!rd.refMsg; width: parent.width; msg: rd.refMsg || ({}); cacheKey: rd.sel.ref; open: true; foldable: false }
                    }
                }
            }

            // ── a reply or Orbit's draft, waiting for a human ──
            Column {
                visible: !!rd.draft || !!rd.approval
                width: parent.width
                spacing: 10
                Row {
                    spacing: 6
                    Icon { name: "spark"; size: 13; color: Theme.accent; anchors.verticalCenter: parent.verticalCenter }
                    MonoLabel {
                        anchors.verticalCenter: parent.verticalCenter
                        readonly property var a: rd.draft || rd.approval
                        text: !a ? "" : a.state === "pending" ? (a.requestedBy === "agent" ? "Orbit drafted a reply · waiting for approval" : "Waiting for approval") : a.state === "failed" ? "Not sent" : a.state
                    }
                }
                Loader {
                    width: parent.width
                    active: !!(rd.draft || rd.approval)
                    sourceComponent: Component { ApprovalCard { approval: rd.draft || rd.approval; mode: (rd.draft || rd.approval).state === "pending" ? "full" : "compact" } }
                }
                Btn {
                    readonly property var a: rd.approval
                    visible: !!a && !!a.payload && !!a.payload.inReplyTo && !!Store.inbox_[a.payload.inReplyTo]
                    kind: "ghost"; icon: "mail"; text: "Open the conversation"
                    onClicked: rd.app.selected = { kind: "thread", key: Store.inbox_[a.payload.inReplyTo].threadKey }
                }
            }
        }
    }

    // One message: folded (sender + first line) or open (header, body, attachments).
    component MessageCard: Card {
        id: mc
        property var msg
        property string cacheKey: ""
        property bool open: true
        property bool foldable: true
        signal toggled()
        readonly property var full: cacheKey ? rd.app.cache[cacheKey] : undefined
        readonly property bool ready: !!full && !full.loading && !full.error
        readonly property bool out: msg.direction === "out"
        implicitHeight: mcol.implicitHeight + 28
        color: out ? Theme.bg2 : Theme.surface
        onOpenChanged: if (open && cacheKey) rd.app.load(cacheKey)
        Component.onCompleted: if (open && cacheKey) rd.app.load(cacheKey)

        Column {
            id: mcol
            x: 16; y: 14
            width: mc.width - 32
            spacing: 10
            RowLayout {
                width: parent.width
                spacing: 12
                Rectangle {
                    Layout.alignment: Qt.AlignTop
                    width: 36; height: 36; radius: 18
                    color: mc.out ? Theme.strongSoft : Theme.accentSoft
                    Txt { anchors.centerIn: parent; text: M.initials(M.personName(mc.msg.from)); font.pixelSize: Theme.tXs; font.weight: Font.DemiBold; color: mc.out ? Theme.strong : Theme.accent }
                }
                Column {
                    Layout.fillWidth: true
                    spacing: 2
                    RowLayout {
                        width: parent.width
                        Txt { Layout.fillWidth: true; lines: 1; text: mc.out ? "You" : M.personName(mc.msg.from); font.weight: Font.DemiBold }
                        Icon { visible: (mc.msg.attachments || 0) > 0; name: "attach"; size: 14; color: Theme.text3 }
                        Txt { text: mc.msg.receivedAt ? T.fmtDay(mc.msg.receivedAt) + " · " + T.fmtTime(mc.msg.receivedAt) : ""; color: Theme.text3; font.pixelSize: Theme.tXs }
                    }
                    Txt {
                        width: parent.width
                        lines: mc.open ? 3 : 1
                        color: Theme.text3
                        font.pixelSize: Theme.tXs + 1
                        text: mc.open
                            ? (mc.out ? "To " : (M.addrOf(mc.msg.from) + (mc.msg.to ? " · to " : ""))) + M.people(mc.msg.to, "").join(", ") + (mc.msg.cc ? " · cc " + M.people(mc.msg.cc, "").join(", ") : "")
                            : M.oneLine(mc.msg.body)
                    }
                }
            }
            // body
            Text {
                visible: mc.open
                width: parent.width
                wrapMode: Text.Wrap
                color: Theme.text
                linkColor: Theme.accent
                font.pixelSize: Theme.tBase
                lineHeight: 1.18
                textFormat: mc.ready && mc.full.html ? Text.StyledText : Text.PlainText
                text: mc.ready ? (mc.full.html || mc.full.text || "") : (mc.msg.body || "")
                onLinkActivated: function (link) { rd.app.openLink(link); }
            }
            Txt { visible: mc.open && !!mc.full && !!mc.full.error; width: parent.width; color: Theme.text3; font.pixelSize: Theme.tXs; text: "Showing the preview. " + (mc.full && mc.full.error ? mc.full.error : "") }
            DotLoader { visible: mc.open && !!mc.full && !!mc.full.loading; size: 6 }
            // attachments
            Flow {
                visible: mc.open && mc.ready && mc.full.attachments.length > 0
                width: parent.width
                spacing: 8
                Repeater {
                    model: mc.ready ? mc.full.attachments : []
                    Rectangle {
                        id: chip
                        required property var modelData
                        readonly property bool busy: rd.app.downloading === mc.full.ref + "/" + modelData.index
                        height: 44
                        width: Math.min(mcol.width, chipRow.implicitWidth + 28)
                        radius: 22
                        color: Theme.surface
                        border.width: 1
                        border.color: Theme.line2
                        Row {
                            id: chipRow
                            x: 14
                            anchors.verticalCenter: parent.verticalCenter
                            spacing: 8
                            Icon { visible: !chip.busy; name: "attach"; size: 16; color: Theme.text2; anchors.verticalCenter: parent.verticalCenter }
                            DotLoader { visible: chip.busy; size: 5; anchors.verticalCenter: parent.verticalCenter }
                            Txt { text: chip.modelData.filename; lines: 1; width: Math.min(implicitWidth, mcol.width - 130); font.pixelSize: Theme.tSm; anchors.verticalCenter: parent.verticalCenter }
                            MonoLabel { text: M.size(chip.modelData.size); anchors.verticalCenter: parent.verticalCenter }
                        }
                        Press { onClicked: rd.app.download(mc.full.ref, chip.modelData) }
                    }
                }
            }
        }
        MouseArea {
            visible: mc.foldable && (!mc.open || rd.thread.length > 1)
            width: parent.width
            height: 64
            onClicked: mc.toggled()
        }
    }
}
