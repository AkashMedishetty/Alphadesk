import QtQuick
import QtQuick.Layouts
import Orbit
import "../../js/mail.js" as M

// Compose / reply / forward. Nothing is sent from here: the hub turns it into an approval
// ("Send for approval"), and a person approves it in the reading pane or Approvals.
Sheet {
    id: cs
    property var app
    property var draft
    property bool busy: false
    property string error: ""
    property bool showCc: !!draft.cc
    property bool withQuote: true
    side: app.wide
    title: draft.mode === "forward" ? "Forward" : draft.mode === "reply" ? "Reply" : draft.mode === "replyAll" ? "Reply all" : "New message"
    onClosed: if (!busy) app.compose = null
    // the send action stays in view above the scrolling fields
    header: Component {
        RowLayout {
            id: hr
            width: parent ? parent.width : 0
            spacing: 10
            Txt { Layout.fillWidth: true; text: cs.title; lines: 1; font.pixelSize: Theme.tMd; font.weight: Font.DemiBold }
            DotLoader { visible: cs.busy; size: 6 }
            Btn { kind: "primary"; icon: "send"; text: "Send for approval"; enabled: !cs.busy && Store.conn !== "offline"; onClicked: cs.send() }
        }
    }

    function send() {
        error = "";
        var body = bodyField.text + (draft.quote && withQuote ? draft.quote : "");
        var req = { mode: draft.mode, to: toField.text.trim(), subject: subjectField.text.trim(), body: body };
        if (ccField.text.trim()) req.cc = ccField.text.trim();
        if (draft.inReplyTo) req.inReplyTo = draft.inReplyTo;
        if (draft.forwardOf) req.forwardOf = draft.forwardOf;
        if (!req.to) { error = "Add who it goes to."; return; }
        if (!bodyField.text.trim() && draft.mode !== "forward") { error = "Write the message first."; return; }
        busy = true;
        Store.api("POST", "/mail/compose", req).then(function (a) {
            cs.busy = false;
            Store.put("approvals", a);
            Store.toast("info", "Waiting for approval · " + (req.subject || "(no subject)"));
            cs.app.composed(a, cs.draft);
        }, function (e) { cs.busy = false; cs.error = e.message; });
    }

    Txt { visible: cs.error !== ""; width: parent.width; text: cs.error; color: Theme.urgent; font.pixelSize: Theme.tSm }
    Field {
        label: "To"
        Input { id: toField; text: cs.draft.to || ""; placeholderText: "name@example.com"; inputMethodHints: Qt.ImhEmailCharactersOnly | Qt.ImhNoAutoUppercase }
    }
    Field {
        visible: cs.showCc
        label: "Cc"
        Input { id: ccField; text: cs.draft.cc || ""; placeholderText: "Optional"; inputMethodHints: Qt.ImhEmailCharactersOnly | Qt.ImhNoAutoUppercase }
    }
    Btn { visible: !cs.showCc; kind: "ghost"; icon: "plus"; text: "Add Cc"; onClicked: cs.showCc = true }
    Field {
        label: "Subject"
        Input { id: subjectField; text: cs.draft.subject || "" }
    }
    Field {
        label: "Message"
        Area { id: bodyField; rows: 7; text: cs.draft.body || ""; placeholderText: cs.draft.mode === "forward" ? "Add a note (optional)" : "Write your message" }
    }
    Column {
        visible: !!cs.draft.quote
        width: parent.width
        spacing: 8
        RowLayout {
            width: parent.width
            Txt { Layout.fillWidth: true; text: cs.draft.mode === "forward" ? "Include the forwarded message" : "Include the original message"; font.pixelSize: Theme.tSm; color: Theme.text2 }
            Toggle { checked: cs.withQuote; onToggled: function (on) { cs.withQuote = on; } }
        }
        Txt {
            visible: cs.withQuote
            width: parent.width
            lines: 4
            text: (cs.draft.quote || "").trim()
            color: Theme.text3
            font.pixelSize: Theme.tXs + 1
        }
        Txt {
            visible: (cs.draft.attachments || 0) > 0
            width: parent.width
            text: cs.draft.attachments === 1 ? "The original's attachment goes with it." : "The original's " + cs.draft.attachments + " attachments go with it."
            color: Theme.text2
            font.pixelSize: Theme.tSm
        }
    }
    Txt { width: parent.width; text: "Nothing is sent until it is approved. You can approve it right after."; color: Theme.text3; font.pixelSize: Theme.tXs; wrapMode: Text.Wrap }
}
