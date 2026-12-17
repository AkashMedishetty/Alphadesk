import QtQuick
import QtQuick.Layouts
import Orbit
import "../../js/time.js" as T

// Mail account: pick the provider, enter the address and an app password, Connect. The hub signs
// in to IMAP and SMTP before it saves anything; the password stays on the hub.
Screen {
    id: su
    property var app
    gap: Theme.s4
    readonly property var acct: app.status
    readonly property var fallbackProviders: [
        { id: "gmail", name: "Google Workspace or Gmail", imap: { host: "imap.gmail.com", port: 993, secure: true }, smtp: { host: "smtp.gmail.com", port: 465, secure: true }, help: "Google needs an app password, not your normal password. Turn on 2-Step Verification, then create one at myaccount.google.com/apppasswords." },
        { id: "microsoft365", name: "Microsoft 365 or Outlook", imap: { host: "outlook.office365.com", port: 993, secure: true }, smtp: { host: "smtp.office365.com", port: 587, secure: false }, help: "Your admin has to allow IMAP and authenticated SMTP for this mailbox." },
        { id: "zoho", name: "Zoho Mail", imap: { host: "imap.zoho.com", port: 993, secure: true }, smtp: { host: "smtp.zoho.com", port: 465, secure: true }, help: "Turn on IMAP access in Zoho Mail settings and use an app-specific password." },
        { id: "other", name: "Other mail host", imap: { host: "", port: 993, secure: true }, smtp: { host: "", port: 465, secure: true }, help: "Use the IMAP and SMTP details from your mail host." }
    ]
    readonly property var providers: app.providers.length ? app.providers : fallbackProviders
    property string provider: "gmail"
    readonly property var preset: { for (var i = 0; i < providers.length; i++) if (providers[i].id === provider) return providers[i]; return providers[providers.length - 1]; }
    property bool showServers: false
    property bool editing: false
    property bool busy: false
    property string error: ""
    property bool confirmRemove: false
    readonly property bool hasAccount: !!acct && !!acct.configured
    readonly property bool form: !hasAccount || editing

    function shortName(name) { return name.replace(" or Gmail", "").replace(" or Outlook", "").replace(" mail host", ""); }
    function pick(id) {
        provider = id;
        var p = preset;
        imapRow.host.text = p.imap.host; imapRow.port.text = String(p.imap.port); imapRow.tls.checked = p.imap.secure;
        smtpRow.host.text = p.smtp.host; smtpRow.port.text = String(p.smtp.port); smtpRow.tls.checked = p.smtp.secure;
        showServers = id === "other";
        error = "";
    }
    function startEdit() {
        editing = true;
        error = "";
        app.loadStatus();
        Store.api("GET", "/mail/account").then(function (r) {
            if (!r.account) return;
            var a = r.account;
            su.provider = a.provider;
            nameField.text = a.name || "";
            emailField.text = a.email;
            userField.text = a.imap.user === a.email ? "" : a.imap.user;
            imapRow.host.text = a.imap.host; imapRow.port.text = String(a.imap.port); imapRow.tls.checked = a.imap.secure;
            smtpRow.host.text = a.smtp.host; smtpRow.port.text = String(a.smtp.port); smtpRow.tls.checked = a.smtp.secure;
        }, function () {});
    }
    function connect() {
        error = "";
        var email = emailField.text.trim();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { error = "Enter your full email address."; return; }
        if (!passField.text && !editing) { error = "Enter the app password."; return; }
        if (!imapRow.host.text.trim() || !smtpRow.host.text.trim()) { showServers = true; error = "Enter the incoming and outgoing servers."; return; }
        var user = userField.text.trim();
        var body = {
            provider: provider, email: email, name: nameField.text.trim() || undefined,
            imap: { host: imapRow.host.text.trim(), port: Number(imapRow.port.text) || 993, secure: imapRow.tls.checked, user: user || undefined },
            smtp: { host: smtpRow.host.text.trim(), port: Number(smtpRow.port.text) || 465, secure: smtpRow.tls.checked, user: user || undefined }
        };
        if (passField.text) body.password = passField.text;
        busy = true;
        Store.api("PUT", "/mail/account", body).then(function (r) {
            su.busy = false;
            su.editing = false;
            passField.text = "";
            su.app.status = r.status;
            su.app.folders = [];
            su.app.loadFolders();
            su.app.setupOpen = false;
            Store.toast("success", "Mail connected · " + email);
        }, function (e) { su.busy = false; su.error = e.message; });
    }
    function remove() {
        if (!confirmRemove) { confirmRemove = true; removeTimer.restart(); return; }
        confirmRemove = false;
        Store.api("DELETE", "/mail/account").then(function (r) {
            su.app.status = r.status;
            su.app.folders = [];
            Store.toast("info", "Mailbox removed from this hub");
        }, function (e) { Store.toast("urgent", e.message); });
    }
    Timer { id: removeTimer; interval: 4000; onTriggered: su.confirmRemove = false }
    Component.onCompleted: pick("gmail")

    BackHead {
        title: su.hasAccount && !su.editing ? "Mail account" : "Set up mail"
        sub: su.form ? "Orbit reads your mailbox and sends from it. Nothing goes out without an approval." : ""
        backAction: function () { if (su.editing) su.editing = false; else if (su.app.configured || su.app.emailMsgs.length) su.app.setupOpen = false; else Sys.home(); }
    }

    Empty { visible: !su.app.isOwner; icon: "mail"; text: "Only the hub owner can connect a mailbox." }

    // ── the connected account ──
    Card {
        visible: su.app.isOwner && su.hasAccount && !su.editing
        width: parent.width
        implicitHeight: ac.implicitHeight + 36
        Column {
            id: ac
            x: 18; y: 18
            width: parent.width - 36
            spacing: 14
            RowLayout {
                width: parent.width
                spacing: 14
                Rectangle { width: 44; height: 44; radius: 22; color: Theme.accentSoft; Icon { anchors.centerIn: parent; name: "mail"; size: 20; color: Theme.accent } }
                Column {
                    Layout.fillWidth: true
                    spacing: 2
                    Txt { width: parent.width; lines: 1; text: su.acct && su.acct.name ? su.acct.name + " · " + su.acct.email : (su.acct ? su.acct.email || "" : ""); font.weight: Font.DemiBold }
                    Txt {
                        width: parent.width; lines: 1; color: Theme.text3; font.pixelSize: Theme.tSm
                        text: su.acct ? ((su.acct.source === "env" ? "Set in the hub's settings" : "Set up on this hub") + (su.acct.lastSyncAt ? " · checked " + T.relative(su.acct.lastSyncAt, Store.now) : "")) : ""
                    }
                }
                Pill {
                    visible: !!su.acct
                    dot: true
                    pulse: !!su.acct && su.acct.state === "connecting"
                    text: !su.acct ? "" : su.acct.state === "connected" ? "Connected" : su.acct.state === "error" ? "Needs attention" : su.acct.state === "connecting" ? "Connecting" : "Off"
                    tone: !su.acct ? "" : su.acct.state === "connected" ? "success" : su.acct.state === "error" ? "urgent" : "accent"
                }
            }
            Txt { visible: !!su.acct && !!su.acct.error; width: parent.width; text: su.acct && su.acct.error ? su.acct.error : ""; color: Theme.urgent; font.pixelSize: Theme.tSm }
            Grid {
                visible: !!su.acct && !!su.acct.folders
                columns: 2
                columnSpacing: 18
                rowSpacing: 6
                MonoLabel { text: "Inbox" }
                Txt { text: su.acct && su.acct.folders ? su.acct.folders.inbox || "—" : ""; font.pixelSize: Theme.tSm }
                MonoLabel { text: "Sent" }
                Txt { text: su.acct && su.acct.folders ? su.acct.folders.sent || "Not found" : ""; font.pixelSize: Theme.tSm }
                MonoLabel { text: "Drafts" }
                Txt { text: su.acct && su.acct.folders ? su.acct.folders.drafts || "Not found" : ""; font.pixelSize: Theme.tSm }
            }
            Flow {
                width: parent.width
                spacing: 8
                Btn { icon: "refresh"; text: "Check now"; enabled: !su.app.syncing; onClicked: su.app.syncNow() }
                Btn { icon: "edit"; text: "Change"; onClicked: su.startEdit() }
                Btn { visible: !su.acct || su.acct.source !== "env"; kind: "danger"; icon: "trash"; text: su.confirmRemove ? "Tap again to remove" : "Remove"; onClicked: su.remove() }
            }
        }
    }

    // ── provider ──
    SectionHead { visible: su.app.isOwner && su.form; title: "Provider" }
    Flow {
        visible: su.app.isOwner && su.form
        width: parent.width
        spacing: 8
        Repeater {
            model: su.providers
            Chip { required property var modelData; text: su.shortName(modelData.name); checked: su.provider === modelData.id; onClicked: su.pick(modelData.id) }
        }
    }
    Card {
        visible: su.app.isOwner && su.form
        width: parent.width
        color: Theme.bg2
        implicitHeight: helpRow.implicitHeight + 28
        RowLayout {
            id: helpRow
            x: 16; y: 14
            width: parent.width - 32
            spacing: 12
            Icon { Layout.alignment: Qt.AlignTop; name: "info"; size: 18; color: Theme.accent }
            Column {
                Layout.fillWidth: true
                spacing: 4
                Txt { width: parent.width; text: su.preset.name; font.weight: Font.DemiBold; font.pixelSize: Theme.tSm }
                Txt { width: parent.width; text: su.preset.help; color: Theme.text2; font.pixelSize: Theme.tSm; lineHeight: 1.15 }
                Txt { width: parent.width; visible: su.provider !== "other"; text: "An app password is a separate password just for Orbit. You can revoke it any time without changing your normal one."; color: Theme.text3; font.pixelSize: Theme.tXs; lineHeight: 1.15 }
            }
        }
    }

    // ── account ──
    SectionHead { visible: su.app.isOwner && su.form; title: "Account" }
    Column {
        visible: su.app.isOwner && su.form
        width: parent.width
        spacing: Theme.s3
        Field { label: "Your name"; hint: "Shown to the people you write to."; Input { id: nameField; placeholderText: "Full name" } }
        Field { label: "Email address"; Input { id: emailField; placeholderText: "you@company.com"; inputMethodHints: Qt.ImhEmailCharactersOnly | Qt.ImhNoAutoUppercase } }
        Field {
            label: "App password"
            hint: su.editing ? "Leave empty to keep the saved password." : ""
            Item {
                height: 46
                Input { id: passField; anchors.fill: parent; rightPadding: 84; echoMode: showPass.checked ? TextInput.Normal : TextInput.Password; inputMethodHints: Qt.ImhSensitiveData | Qt.ImhNoPredictiveText | Qt.ImhNoAutoUppercase; placeholderText: su.editing ? "Saved" : "" }
                Btn { id: showPass; property bool checked: false; kind: "ghost"; text: checked ? "Hide" : "Show"; anchors.right: parent.right; anchors.rightMargin: 1; anchors.verticalCenter: parent.verticalCenter; onClicked: checked = !checked }
            }
        }
    }

    // ── servers ──
    RowLayout {
        visible: su.app.isOwner && su.form
        width: parent.width
        Txt { Layout.fillWidth: true; text: "Server settings"; font.weight: Font.Medium }
        Txt { visible: !su.showServers; text: su.preset.imap.host ? su.preset.imap.host : ""; color: Theme.text3; font.pixelSize: Theme.tXs }
        Toggle { checked: su.showServers; onToggled: function (on) { su.showServers = on; } }
    }
    Column {
        visible: su.app.isOwner && su.form && su.showServers
        width: parent.width
        spacing: Theme.s3
        Txt { width: parent.width; text: "Incoming (IMAP)"; color: Theme.text2; font.pixelSize: Theme.tSm; font.weight: Font.Medium }
        ServerRow { id: imapRow }
        Txt { width: parent.width; text: "Outgoing (SMTP)"; color: Theme.text2; font.pixelSize: Theme.tSm; font.weight: Font.Medium }
        ServerRow { id: smtpRow }
        Field { label: "User name"; hint: "Leave empty to use the email address."; Input { id: userField; inputMethodHints: Qt.ImhNoAutoUppercase | Qt.ImhNoPredictiveText } }
    }

    Txt { visible: su.error !== ""; width: parent.width; text: su.error; color: Theme.urgent; font.pixelSize: Theme.tSm; lineHeight: 1.15 }
    RowLayout {
        visible: su.app.isOwner && su.form
        width: parent.width
        spacing: 12
        DotLoader { visible: su.busy; size: 6 }
        Txt { Layout.fillWidth: true; visible: su.busy; text: "Checking the sign-in…"; color: Theme.text2; font.pixelSize: Theme.tSm }
        Item { Layout.fillWidth: true; visible: !su.busy }
        Btn { visible: su.editing; kind: "ghost"; text: "Cancel"; onClicked: { su.editing = false; su.error = ""; } }
        Btn { kind: "primary"; icon: "check"; text: su.editing ? "Save" : "Connect"; enabled: !su.busy; onClicked: su.connect() }
    }

    component ServerRow: RowLayout {
        property alias host: hostIn
        property alias port: portIn
        property alias tls: tlsToggle
        width: parent ? parent.width : 0
        spacing: 10
        Input { id: hostIn; Layout.fillWidth: true; placeholderText: "mail.example.com"; inputMethodHints: Qt.ImhUrlCharactersOnly | Qt.ImhNoAutoUppercase }
        Input { id: portIn; Layout.preferredWidth: 84; inputMethodHints: Qt.ImhDigitsOnly; horizontalAlignment: TextInput.AlignHCenter }
        Txt { text: "TLS"; color: Theme.text2; font.pixelSize: Theme.tSm }
        Toggle { id: tlsToggle }
    }
}
