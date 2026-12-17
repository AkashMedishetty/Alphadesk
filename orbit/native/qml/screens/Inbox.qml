import QtQuick
import QtQuick.Layouts
import Orbit
import "../js/derive.js" as D
import "../js/labels.js" as L
import "../js/time.js" as T

// Inbox: triaged threads; with a thread key, the conversation + Orbit's drafted reply.
Item {
    id: s
    property string thread: ""
    property string filter: Store.query.f || "all"
    readonly property var filters: [["all", "All"], ["urgent", "Urgent"], ["needs-reply", "Needs reply"], ["unread", "Unread"], ["fyi", "FYI"], ["whatsapp", "WhatsApp"], ["email", "Email"], ["slack", "Slack"]]
    readonly property var threads: D.groupThreads(Store.inbox)
    readonly property var shown: threads.filter(function (t) {
        switch (filter) {
        case "all": return true;
        case "unread": return t.unread > 0;
        case "urgent": case "needs-reply": case "fyi": return t.triage === filter;
        default: return t.channel === filter;
        }
    }).slice(0, 100)
    readonly property int urgentCount: threads.filter(function (t) { return t.triage === "urgent" && t.unread; }).length
    readonly property int unreadCount: threads.filter(function (t) { return t.unread; }).length
    readonly property var current: { if (!thread) return undefined; for (var i = 0; i < threads.length; i++) if (threads[i].key === thread) return threads[i]; return undefined; }
    readonly property var messages: thread ? Store.inbox.filter(function (m) { return m.threadKey === s.thread; }).slice(0, 100).reverse() : []
    readonly property var draft: current && current.draftApprovalId ? Store.approvals_[current.draftApprovalId] : undefined
    readonly property var event: { for (var i = 0; i < messages.length; i++) if (messages[i].eventId) return Store.events_[messages[i].eventId]; return undefined; }
    readonly property var phoneRe: /^\+?[\d\s-]{7,16}$/

    Connections {
        target: Store
        function onQueryChanged() { if (Store.section === "inbox" && Store.query.f) s.filter = Store.query.f; }
    }

    // Opening a thread marks its inbound messages read.
    onMessagesChanged: if (thread) {
        var ids = messages.filter(function (m) { return m.direction === "in" && !m.read; }).map(function (m) { return m.id; });
        if (ids.length) Qt.callLater(function () { Store.markRead(ids); });
    }

    function threadName(t) {
        if (!phoneRe.test(t.title)) return t.title;
        var withVendor = Store.inbox.filter(function (m) { return m.threadKey === t.key && m.vendorId; })[0];
        var v = withVendor ? Store.vendors_[withVendor.vendorId] : undefined;
        if (v) return v.name;
        var d = t.title.replace(/[^\d+]/g, "");
        return d.indexOf("+91") === 0 && d.length === 13 ? "+91 " + d.slice(3, 8) + " " + d.slice(8) : t.title;
    }
    function initials(str) {
        return str.replace(/[<(].*$/, "").replace(/@.*/, "").split(/[\s·]+/).filter(function (w) { return /^[A-Za-z0-9\u00C0-\uFFFF]/.test(w); })
                  .slice(0, 2).map(function (w) { return w.charAt(0).toUpperCase(); }).join("");
    }
    function draftReply() {
        if (!current) return;
        var ins = messages.filter(function (m) { return m.direction === "in"; });
        var last = ins[ins.length - 1];
        var via = current.channel === "email" ? "an email" : current.channel === "whatsapp" ? "a WhatsApp" : "a message";
        Store.ask("Draft " + via + " reply to " + current.title + (last ? " about: “" + last.body.slice(0, 160) + "”" : ""));
    }

    // ── thread list ──
    Screen {
        visible: !s.thread
        anchors.fill: parent
        gap: Theme.s4
        ScreenHead {
            title: "Inbox"
            Pill { visible: s.unreadCount > 0; text: s.unreadCount + " unread"; tone: "accent"; anchors.verticalCenter: parent.verticalCenter }
        }
        Flickable {
            width: parent.width
            height: 44
            contentWidth: chips.implicitWidth
            clip: true
            boundsBehavior: Flickable.StopAtBounds
            Row {
                id: chips
                spacing: Theme.s2
                Repeater {
                    model: s.filters
                    Chip { required property var modelData; text: modelData[1]; checked: s.filter === modelData[0]; badge: modelData[0] === "urgent" ? s.urgentCount : 0; onClicked: s.filter = modelData[0] }
                }
            }
        }
        Card {
            visible: s.shown.length > 0
            width: parent.width
            implicitHeight: tl.implicitHeight
            Column {
                id: tl
                width: parent.width
                Repeater {
                    model: s.shown
                    Row1 {
                        id: row
                        required property var modelData
                        required property int index
                        readonly property string name: s.threadName(modelData)
                        last: index === s.shown.length - 1
                        onClicked: Store.go("/inbox/" + encodeURIComponent(modelData.key))
                        Item {
                            Layout.alignment: Qt.AlignTop
                            width: 42; height: 42
                            Rectangle {
                                anchors.fill: parent; radius: 21
                                color: modelData.channel === "whatsapp" ? Qt.rgba(37 / 255, 211 / 255, 102 / 255, 0.16) : modelData.channel === "email" ? Theme.accentSoft : Theme.surface3
                                Txt { visible: !s.phoneRe.test(row.name); anchors.centerIn: parent; text: s.initials(row.name); font.weight: Font.DemiBold; font.pixelSize: Theme.tSm; color: Theme.text }
                                Icon { visible: s.phoneRe.test(row.name); anchors.centerIn: parent; name: "user"; size: 18; color: Theme.text2 }
                            }
                            Rectangle {
                                x: 26; y: 26; width: 18; height: 18; radius: 9
                                color: Theme.surface
                                Icon { anchors.centerIn: parent; name: L.CHANNEL_ICON[modelData.channel] || "spark"; size: 11; stroke: 2.2; color: modelData.channel === "whatsapp" ? Theme.wa : Theme.text2 }
                            }
                        }
                        Column {
                            Layout.fillWidth: true
                            spacing: 3
                            RowLayout {
                                width: parent.width
                                Txt { Layout.fillWidth: true; text: row.name; lines: 1; font.weight: modelData.unread ? Font.Bold : Font.Medium }
                                Txt { text: T.relative(modelData.last.receivedAt, Store.now); color: Theme.text3; font.pixelSize: Theme.tXs }
                            }
                            Txt {
                                width: parent.width
                                text: (modelData.last.direction === "out" ? "You: " : "") + (modelData.last.subject ? modelData.last.subject + " — " : "") + modelData.last.body
                                lines: 2
                                color: modelData.unread ? Theme.text : Theme.text2
                                font.pixelSize: Theme.tSm
                            }
                            Row {
                                visible: (modelData.triage && modelData.triage !== "fyi") || draftPill.visible
                                spacing: 6
                                topPadding: 2
                                Pill { visible: !!modelData.triage && modelData.triage !== "fyi"; text: L.TRIAGE_LABEL[modelData.triage] || ""; tone: L.TRIAGE_TONE[modelData.triage] || "" }
                                Pill { id: draftPill; visible: !!modelData.draftApprovalId && !!Store.approvals_[modelData.draftApprovalId] && Store.approvals_[modelData.draftApprovalId].state === "pending"; text: "Draft ready"; tone: "accent"; icon: "spark" }
                            }
                        }
                        Badge { count: modelData.unread; accent: true }
                    }
                }
            }
        }
        Empty { visible: !s.shown.length; icon: "inbox"; text: "Nothing here." }
    }

    // ── conversation ──
    Screen {
        id: conv
        visible: !!s.thread
        anchors.fill: parent
        gap: Theme.s4
        BackHead {
            title: s.current ? s.threadName(s.current) : "Conversation"
            sub: s.current ? L.CHANNEL_LABEL[s.current.channel] + (s.event ? " · " + s.event.title : "") : ""
            fallback: "/inbox"
            Btn {
                visible: !!s.current && /^\+?\d{7,15}$/.test(s.current.key) && Native.orbitOS
                icon: "whatsapp"; iconSize: 19
                onClicked: Store.showApp("whatsapp")
            }
        }
        Repeater {
            model: s.messages
            Column {
                required property var modelData
                required property int index
                width: conv.innerWidth
                spacing: 8
                Txt {
                    visible: index === 0 || T.dayKey(s.messages[index - 1].receivedAt) !== T.dayKey(modelData.receivedAt)
                    anchors.horizontalCenter: parent.horizontalCenter
                    text: T.fmtDay(modelData.receivedAt)
                    color: Theme.text3
                    font.pixelSize: Theme.tXs
                    font.weight: Font.DemiBold
                }
                Rectangle {
                    readonly property bool out: modelData.direction === "out"
                    anchors.right: out ? parent.right : undefined
                    width: Math.min(parent.width * 0.78, Math.max(bodyTxt.implicitWidth, subjTxt.implicitWidth, metaRow.implicitWidth) + 28)
                    height: bubble.implicitHeight + 20
                    radius: 16
                    color: out ? Theme.accentSoft : Theme.surface
                    border.width: out ? 0 : 1
                    border.color: Theme.line
                    Column {
                        id: bubble
                        x: 14; y: 10
                        width: parent.width - 28
                        spacing: 4
                        Txt { id: subjTxt; visible: !!modelData.subject; width: parent.width; text: modelData.subject || ""; font.weight: Font.DemiBold; font.pixelSize: Theme.tSm }
                        Txt { id: bodyTxt; width: Math.min(implicitWidth, parent.width); text: modelData.body; lineHeight: 1.1 }
                        Row {
                            id: metaRow
                            anchors.right: parent.right
                            spacing: 8
                            Pill { visible: !!modelData.triage && modelData.direction === "in"; text: L.TRIAGE_LABEL[modelData.triage] || ""; tone: L.TRIAGE_TONE[modelData.triage] || "" }
                            Txt { text: T.fmtTime(modelData.receivedAt) + (modelData.delivery ? " · " + modelData.delivery : ""); color: modelData.delivery === "failed" ? Theme.urgent : Theme.text3; font.pixelSize: Theme.tXs; anchors.verticalCenter: parent.verticalCenter }
                        }
                    }
                }
            }
        }
        Column {
            visible: !!s.draft
            width: parent.width
            spacing: 10
            Row {
                spacing: 6
                Icon { name: "spark"; size: 13; color: Theme.accent }
                Txt { text: "ORBIT DRAFTED A REPLY"; color: Theme.text3; font.pixelSize: Theme.tXs; font.weight: Font.DemiBold; font.letterSpacing: 1 }
            }
            Loader {
                width: parent.width
                active: !!s.draft
                sourceComponent: Component { ApprovalCard { approval: s.draft; mode: s.draft.state === "pending" ? "full" : "compact" } }
            }
        }
        Btn { visible: !s.draft && !!s.current; width: parent.width; icon: "spark"; text: "Draft a reply with Orbit"; onClicked: s.draftReply() }
    }
}
