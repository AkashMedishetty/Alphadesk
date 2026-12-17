import QtQuick
import QtQuick.Layouts
import Orbit
import "../js/mail.js" as M

// Mail: the hub's IMAP/SMTP mailbox. Mailboxes (Inbox, Sent, For approval, Drafts and the rest),
// threads with unread dots and triage, search, a reading pane (two panes in landscape, list →
// message when narrow), compose / reply / forward as approvals, attachments to ~/Downloads, and
// the account setup. Sending always goes through an approval on the hub.
Item {
    id: mail

    // ── hub state ──
    property var status: null
    property bool statusLoaded: false
    property var providers: []
    property var folders: []

    // ── view state ──
    property string box: "inbox"        // inbox | sent | approvals | f:<folder path>
    property string query: ""
    property var selected: null          // {kind: "thread", key} | {kind: "ref", ref, folder} | {kind: "approval", id}
    property bool setupOpen: false
    property var compose: null           // {mode, to, cc, subject, body, quote, inReplyTo, forwardOf, attachments}
    property var folderItems: []
    property bool folderLoading: false
    property string folderError: ""
    property var serverResults: null
    property bool searching: false
    property bool syncing: false
    property var cache: ({})             // message id / ref → full message | {loading} | {error}
    property string downloading: ""      // "<ref>/<index>" while a file is saved

    readonly property bool wide: width >= 820
    readonly property bool isOwner: !!(Store.me && Store.me.user && Store.me.user.role === "owner")
    readonly property bool configured: !!(status && status.configured)
    readonly property string own: status && status.email ? status.email.toLowerCase() : ""
    readonly property var emailMsgs: Store.inbox.filter(function (m) { return m.channel === "email"; })
    readonly property var inboxRows: M.threads(emailMsgs, "inbox", own)
    readonly property var sentRows: M.threads(emailMsgs, "sent", own)
    readonly property var pendingMail: Store.approvals.filter(function (a) { return a.kind === "send_email" && a.state === "pending"; })
    readonly property int unread: inboxRows.filter(function (t) { return t.unread > 0; }).length
    readonly property bool setupVisible: setupOpen || (statusLoaded && !configured && emailMsgs.length === 0 && isOwner)

    readonly property var boxes: {
        var out = [{ key: "inbox", label: "Inbox", badge: unread }, { key: "sent", label: "Sent", badge: 0 }, { key: "approvals", label: "For approval", badge: pendingMail.length }];
        var drafts = status && status.folders ? status.folders.drafts : "";
        if (drafts) out.push({ key: "f:" + drafts, label: "Drafts", badge: 0 });
        folders.forEach(function (f) {
            if (f.role === "inbox" || f.role === "sent" || f.role === "drafts") return;
            out.push({ key: "f:" + f.path, label: f.name, badge: 0 });
        });
        return out;
    }

    readonly property var rows: {
        var list;
        if (serverResults) list = serverResults.map(headerRow);
        else if (box === "inbox") list = inboxRows;
        else if (box === "sent") list = sentRows;
        else if (box === "approvals") list = pendingMail.map(function (a) {
            var p = a.payload || {};
            var to = M.people(p.to, own);
            return { kind: "approval", key: a.id, name: "To " + (to[0] || p.to || ""), subject: p.subject || a.title, snippet: M.oneLine(a.editableText || p.body), at: a.createdAt, unread: 0, state: "" };
        });
        else list = folderItems.map(headerRow);
        return query && !serverResults ? list.filter(function (r) { return M.matches(r, query); }) : list;
    }

    function headerRow(h) {
        var mine = M.addrOf(h.from) === own;
        return { kind: "ref", key: h.ref, ref: h.ref, id: h.id || "", folder: h.folder, name: mine ? "To " + (M.people(h.to, own)[0] || "(no recipient)") : M.personName(h.from),
                 subject: h.subject, snippet: h.snippet, at: h.date, unread: h.read ? 0 : 1, attachments: h.attachments };
    }

    function isSelected(row) {
        if (!selected) return false;
        if (row.kind === "thread") return selected.kind === "thread" && selected.key === row.key;
        if (row.kind === "approval") return selected.kind === "approval" && selected.id === row.key;
        return selected.kind === "ref" && selected.ref === row.ref;
    }

    function choose(row) {
        if (row.kind === "thread") selected = { kind: "thread", key: row.key };
        else if (row.kind === "approval") selected = { kind: "approval", id: row.key };
        else if (row.id && Store.inbox_[row.id]) selected = { kind: "thread", key: Store.inbox_[row.id].threadKey };
        else selected = { kind: "ref", ref: row.ref, folder: row.folder };
    }

    // ── navigation ──
    function back() {
        if (compose) { compose = null; return true; }
        if (setupOpen && (configured || emailMsgs.length)) { setupOpen = false; return true; }
        if (!wide && selected) { selected = null; return true; }
        if (serverResults) { serverResults = null; return true; }
        return false;
    }

    function setBox(key) {
        box = key;
        serverResults = null;
        if (!wide) selected = null;
        if (key.indexOf("f:") === 0) loadFolder(key.slice(2));
    }

    // ── hub calls ──
    function loadStatus() {
        Store.api("GET", "/mail/status").then(function (s) {
            mail.status = s;
            mail.statusLoaded = true;
            if (s.configured && !mail.folders.length) mail.loadFolders();
        }, function () { mail.status = { configured: false, state: "off" }; mail.statusLoaded = true; });
    }
    function loadProviders() {
        Store.api("GET", "/mail/providers").then(function (p) { mail.providers = p; }, function () {});
    }
    function loadFolders() {
        Store.api("GET", "/mail/folders").then(function (f) { mail.folders = f; }, function () {});
    }
    function loadFolder(path) {
        folderLoading = true;
        folderError = "";
        folderItems = [];
        Store.api("GET", "/mail/folders/messages?limit=60&path=" + encodeURIComponent(path)).then(function (items) {
            if (mail.box === "f:" + path) mail.folderItems = items;
            mail.folderLoading = false;
        }, function (e) { mail.folderLoading = false; mail.folderError = e.message; });
    }
    function searchServer() {
        if (!query.trim()) return;
        searching = true;
        var q = query.trim();
        Store.api("GET", "/mail/search?q=" + encodeURIComponent(q)).then(function (r) {
            mail.searching = false;
            mail.serverResults = r;
        }, function (e) { mail.searching = false; Store.toast("warn", e.message); });
    }
    function syncNow() {
        if (syncing) return;
        syncing = true;
        Store.api("POST", "/mail/sync").then(function (r) {
            mail.syncing = false;
            Store.toast("success", r.created ? r.created + (r.created === 1 ? " new message" : " new messages") : "Mail is up to date");
            mail.loadStatus();
            if (mail.box.indexOf("f:") === 0) mail.loadFolder(mail.box.slice(2));
        }, function (e) { mail.syncing = false; Store.toast("warn", e.message); });
    }

    /** Full message (body, rich text, attachments) by inbox id or folder ref, cached. */
    function load(ref, force) {
        if (!ref || (cache[ref] && !force && !cache[ref].error)) return;
        setCache(ref, { loading: true });
        Store.api("GET", "/mail/messages/" + encodeURIComponent(ref)).then(function (r) { mail.setCache(ref, r); },
                                                                         function (e) { mail.setCache(ref, { error: e.message }); });
    }
    function setCache(ref, v) { var c = Object.assign({}, cache); c[ref] = v; cache = c; }

    // ── compose ──
    /** mode: new | reply | replyAll | forward; src: an inbox message (with its full form, if loaded) or a full folder message. */
    function openCompose(mode, src, full) {
        if (!configured) { Store.toast("info", "Set up a mailbox first."); return; }
        if (mode === "new" || !src) { compose = { mode: "new", to: src && src.to || "", cc: "", subject: src && src.subject || "", body: src && src.body || "", quote: "" }; return; }
        var base = full && !full.loading && !full.error ? full : src;
        var rc = mode === "forward" ? { to: "", cc: "" } : M.replyTo(base, mode === "replyAll", own);
        var inboxId = src.id && Store.inbox_[src.id] ? src.id : (full && full.id) || "";
        compose = {
            mode: mode, to: rc.to, cc: rc.cc,
            subject: M.reSubject(base.subject, mode === "forward" ? "forward" : "reply"),
            body: "", quote: M.quote(base, mode === "forward" ? "forward" : "reply"),
            inReplyTo: mode === "forward" ? "" : inboxId,
            forwardOf: mode === "forward" ? (full && full.ref) || inboxId || src.ref || "" : "",
            attachments: mode === "forward" && full && full.attachments ? full.attachments.length : 0
        };
    }
    function composed(approval, c) {
        compose = null;
        if (c.inReplyTo && Store.inbox_[c.inReplyTo]) {
            selected = { kind: "thread", key: Store.inbox_[c.inReplyTo].threadKey };
        } else {
            box = "approvals";
            serverResults = null;
            selected = { kind: "approval", id: approval.id };
        }
    }
    function draftWithOrbit(t) {
        var ins = t.msgs ? t.msgs.filter(function (m) { return m.direction === "in"; }) : [];
        var last = ins[ins.length - 1];
        Store.ask("Draft an email reply to " + (last ? M.personName(last.from) : "this thread") + (last ? " about “" + (last.subject || "") + "”: “" + M.oneLine(last.body).slice(0, 160) + "”" : ""));
        Sys.open("work");
    }

    // ── attachments: one-time link from the hub → ~/Downloads → open ──
    ShellProcess {
        id: fetcher
        property string target: ""
        onFinished: function (code) {
            var path = target;
            mail.downloading = "";
            if (code === 0) { Store.toast("success", "Saved to Downloads", { label: "Open", run: function () { Sys.openFile(path); } }); Sys.openFile(path); }
            else Store.toast("urgent", "Could not download the attachment.");
        }
    }
    function download(ref, att) {
        if (downloading) { Store.toast("info", "One download at a time."); return; }
        downloading = ref + "/" + att.index;
        Store.api("POST", "/mail/messages/" + encodeURIComponent(ref) + "/attachments/" + att.index + "/link").then(function (r) {
            var dir = Files.home + "/Downloads";
            Files.mkdir(Files.home, "Downloads");
            var name = M.safeFilename(r.filename || att.filename);
            var taken = {};
            Files.list(dir).forEach(function (f) { taken[f.name] = true; });
            var dot = name.lastIndexOf("."), stem = dot > 0 ? name.slice(0, dot) : name, ext = dot > 0 ? name.slice(dot) : "";
            for (var n = 2; taken[name] && n < 100; n++) name = stem + " (" + n + ")" + ext;
            var path = dir + "/" + name;
            var url = Store.hubUrl + r.path;
            if (/['\\\n]/.test(url + path)) { mail.downloading = ""; Store.toast("urgent", "Could not download the attachment."); return; }
            fetcher.target = path;
            fetcher.run("curl -fsS --max-time 120 -o '" + path + "' '" + url + "' || wget -q -T 120 -O '" + path + "' '" + url + "'");
        }, function (e) { mail.downloading = ""; Store.toast("urgent", e.message); });
    }
    function openLink(url) {
        Store.device("POST", "/apps/web", { url: url }).then(null, function () { Store.toast("info", url); });
    }

    // ── launch arguments (Sys.appArgs.mail): {box, open, compose: new|setup, to, subject, body, q} ──
    function applyArgs() {
        var a = Sys.appArgs.mail;
        if (!a) return;
        Sys.setArgs("mail", null);
        if (a.box || a.open) setupOpen = false;
        if (a.box) setBox(a.box);
        if (a.q) query = a.q;
        if (a.setup) setupOpen = true;
        if (a.open) {
            var m = Store.inbox_[a.open];
            if (m) selected = { kind: "thread", key: m.threadKey };
            else if (a.open.indexOf("mail:") === 0) selected = { kind: "thread", key: a.open };
            else selected = { kind: "ref", ref: a.open };
        }
        if (a.compose === "new") compose = { mode: "new", to: a.to || "", cc: "", subject: a.subject || "", body: a.body || "", quote: "" };
        else if (a.compose && selected && selected.kind === "thread") Qt.callLater(function () { reader.composeFromLatest(a.compose); });
    }
    Connections { target: Sys; function onAppArgsChanged() { mail.applyArgs(); } }
    Component.onCompleted: { loadStatus(); loadProviders(); applyArgs(); }
    Timer { interval: 60000; repeat: true; running: mail.visible; onTriggered: mail.loadStatus() }

    // ── setup ──
    MailSetup {
        anchors.fill: parent
        visible: mail.setupVisible
        app: mail
    }

    // ── mailbox + list ──
    Item {
        anchors.fill: parent
        visible: !mail.setupVisible

        Rectangle {
            id: listPane
            width: mail.wide ? Math.round(Math.min(400, Math.max(330, parent.width * 0.38))) : parent.width
            height: parent.height
            visible: mail.wide || !mail.selected
            color: mail.wide ? Theme.bg2 : "transparent"
            Rectangle { visible: mail.wide; anchors.right: parent.right; width: 1; height: parent.height; color: Theme.line }

            Column {
                id: head
                x: mail.wide ? 20 : (listPane.width >= 560 ? 28 : 16)
                y: 14
                width: listPane.width - 2 * x
                spacing: 10
                RowLayout {
                    width: parent.width
                    spacing: 4
                    Column {
                        Layout.fillWidth: true
                        Txt { text: "Mail"; font.pixelSize: 30; font.weight: Font.Medium; font.letterSpacing: -0.9 }
                        Row {
                            spacing: 6
                            visible: mail.statusLoaded
                            Dot { anchors.verticalCenter: parent.verticalCenter; tone: !mail.configured ? "" : mail.status.state === "error" ? "urgent" : mail.status.state === "connected" ? "live" : "accent"; pulse: mail.configured && mail.status.state === "connecting" }
                            Txt {
                                width: Math.min(implicitWidth, head.width - 140)
                                lines: 1
                                color: mail.configured && mail.status.state === "error" ? Theme.urgent : Theme.text3
                                font.pixelSize: Theme.tXs
                                text: !mail.configured ? "No mailbox connected" : mail.status.state === "error" ? "Needs attention · " + mail.status.email : mail.status.email
                            }
                        }
                    }
                    Btn { visible: mail.configured; kind: "ghost"; icon: "refresh"; enabled: !mail.syncing; onClicked: mail.syncNow() }
                    Btn { visible: mail.isOwner; kind: "ghost"; icon: "settings"; onClicked: mail.setupOpen = true }
                    Btn { kind: "primary"; icon: "edit"; enabled: mail.configured; onClicked: mail.openCompose("new") }
                }
                // search
                Item {
                    width: parent.width
                    height: 46
                    Input {
                        id: search
                        anchors.fill: parent
                        leftPadding: 42
                        rightPadding: 44
                        placeholderText: "Search mail"
                        text: mail.query
                        inputMethodHints: Qt.ImhNoPredictiveText
                        onTextChanged: { mail.query = text; if (!text) mail.serverResults = null; }
                        onAccepted: if (mail.configured) mail.searchServer()
                    }
                    Icon { x: 14; anchors.verticalCenter: parent.verticalCenter; name: "search"; size: 18; color: Theme.text3 }
                    Btn { visible: search.text !== ""; kind: "ghost"; icon: "x"; anchors.right: parent.right; anchors.rightMargin: 1; anchors.verticalCenter: parent.verticalCenter; onClicked: { search.text = ""; mail.serverResults = null; } }
                }
                // mailboxes
                Flickable {
                    width: parent.width
                    height: 40
                    contentWidth: chips.implicitWidth
                    clip: true
                    boundsBehavior: Flickable.StopAtBounds
                    Row {
                        id: chips
                        spacing: Theme.s2
                        Repeater {
                            model: mail.boxes
                            Chip {
                                required property var modelData
                                text: modelData.label
                                checked: mail.box === modelData.key && !mail.serverResults
                                badge: modelData.badge
                                onClicked: mail.setBox(modelData.key)
                            }
                        }
                    }
                }
                // not connected yet (mail from another source is still shown)
                Card {
                    visible: mail.statusLoaded && !mail.configured
                    width: parent.width
                    implicitHeight: nc.implicitHeight + 24
                    RowLayout {
                        id: nc
                        x: 14; y: 12
                        width: parent.width - 28
                        spacing: 10
                        Txt { Layout.fillWidth: true; text: mail.isOwner ? "Connect your mailbox to sync and reply from here." : "The hub owner can connect a mailbox."; color: Theme.text2; font.pixelSize: Theme.tSm }
                        Btn { visible: mail.isOwner; kind: "primary"; text: "Set up"; onClicked: mail.setupOpen = true }
                    }
                }
                Row {
                    visible: !!mail.serverResults
                    spacing: 8
                    MonoLabel { anchors.verticalCenter: parent.verticalCenter; text: mail.serverResults ? mail.serverResults.length + " found on the server" : "" }
                    Txt { anchors.verticalCenter: parent.verticalCenter; text: "Clear"; color: Theme.accent; font.pixelSize: Theme.tSm; MouseArea { anchors.fill: parent; anchors.margins: -14; onClicked: mail.serverResults = null } }
                }
            }

            ListView {
                id: list
                anchors.top: head.bottom
                anchors.topMargin: 8
                anchors.bottom: parent.bottom
                x: mail.wide ? 0 : head.x - 12
                width: mail.wide ? listPane.width - 1 : head.width + 24
                clip: true
                model: mail.rows
                boundsBehavior: Flickable.StopAtBounds
                cacheBuffer: 600
                delegate: MailRow {
                    required property var modelData
                    required property int index
                    row: modelData
                    selected: mail.wide && mail.isSelected(modelData)
                    last: index === mail.rows.length - 1
                    onClicked: mail.choose(modelData)
                }
                footer: Item {
                    width: list.width
                    height: footCol.implicitHeight + 40
                    Column {
                        id: footCol
                        y: 16
                        width: parent.width
                        spacing: 10
                        Txt {
                            visible: !mail.rows.length && !mail.folderLoading && !mail.searching
                            width: parent.width
                            horizontalAlignment: Text.AlignHCenter
                            color: Theme.text3
                            font.pixelSize: Theme.tSm
                            text: mail.folderError ? mail.folderError
                                : mail.query ? "No mail matches “" + mail.query + "”."
                                : mail.box === "approvals" ? "Nothing is waiting for approval."
                                : mail.box === "sent" ? "Nothing sent yet."
                                : "No mail here."
                        }
                        DotLoader { visible: mail.folderLoading || mail.searching; anchors.horizontalCenter: parent.horizontalCenter }
                        Btn {
                            visible: mail.configured && mail.query.trim() !== "" && !mail.serverResults && !mail.searching && (mail.box === "inbox" || mail.box === "sent")
                            anchors.horizontalCenter: parent.horizontalCenter
                            icon: "search"
                            text: "Search the whole mailbox"
                            onClicked: mail.searchServer()
                        }
                    }
                }
            }
        }

        MailReader {
            id: reader
            app: mail
            x: mail.wide ? listPane.width : 0
            width: mail.wide ? parent.width - listPane.width : parent.width
            height: parent.height
            visible: mail.wide || !!mail.selected
        }
    }

    Loader {
        anchors.fill: parent
        active: !!mail.compose
        z: 60
        sourceComponent: Component { MailCompose { app: mail; draft: mail.compose } }
    }
}
