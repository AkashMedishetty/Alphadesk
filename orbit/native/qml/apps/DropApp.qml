import QtQuick
import QtQuick.Layouts
import Orbit
import "../js/drop.js" as F
import "../js/time.js" as T

// Drop: AirDrop-style sharing with the phones and computers nearby (LocalSend, any platform),
// plus links and clipboard text to your own computers through the hub (orbit-helper).
// Files asks to share with Sys.appArgs.drop = { paths: [...] }.
Item {
    id: dr
    property string page: Native.env("ORBIT_DROP_PAGE") || "main"   // main | pick | settings
    property var paths: []
    property string dismissed: ""        // an incoming request hidden with Back / tap outside
    property double scanningUntil: 0
    readonly property bool wide: width >= 820
    readonly property int pad: width >= 640 ? Theme.s7 : Theme.s4
    readonly property var incoming: dc.incoming
    readonly property string message: msg.text.trim()
    readonly property bool hasSomething: paths.length > 0 || message !== ""
    readonly property var helpers: Store.devices.filter(function (d) { return d.kind === "helper" || d.capabilities.indexOf("open_url") >= 0; })
    readonly property var activeTransfers: dc.transfers.filter(F.active)
    readonly property bool scanning: dc.peers.length === 0 || scanningUntil > 0

    function back() {
        if (page === "pick") { if (!picker.item || !picker.item.up()) page = "main"; return true; }
        if (page !== "main") { page = "main"; return true; }
        if (incoming && dismissed !== incoming.id) { dismissed = incoming.id; return true; }
        return false;
    }
    function load() {
        var a = Sys.appArgs.drop;
        if (a && a.paths && a.paths.length) {
            addPaths(a.paths);
            Sys.setArgs("drop", null);
        }
    }
    function addPaths(ps) {
        var p = paths.slice();
        ps.forEach(function (x) { if (p.indexOf(x) < 0) p.push(x); });
        paths = p;
    }
    function removePath(x) { paths = paths.filter(function (p) { return p !== x; }); }
    function scan() {
        scanningUntil = Date.now() + 4000;
        scanTick.restart();
        dc.act("POST", "/scan", {});
    }
    /** Send what is chosen (files and/or the message) to a nearby LocalSend device. */
    function sendTo(peer) {
        if (!hasSomething) { page = "pick"; pendingPeer = peer.fingerprint; return; }
        if (paths.length) dc.act("POST", "/send", { peer: peer.fingerprint, paths: paths }).then(function () { dr.paths = []; });
        if (message) dc.act("POST", "/send-text", { peer: peer.fingerprint, text: message }).then(function () { msg.text = ""; });
    }
    property string pendingPeer: ""
    function busyWith(peer) { return activeTransfers.some(function (x) { return x.direction === "out" && x.peer === peer.alias; }); }
    function sizeOf(p) { var d = p.slice(0, p.lastIndexOf("/")); var e = Files.list(d, true).filter(function (x) { return x.path === p; })[0]; return e ? e.size : 0; }
    readonly property var pathInfo: paths.map(function (p) { return { path: p, name: F.base(p), size: dr.sizeOf(p) }; })

    DropClient { id: dc; active: true }
    Timer { id: scanTick; interval: 4100; onTriggered: dr.scanningUntil = 0 }
    // screenshot hook: ORBIT_DROP_SCROLL=1 shows the end of the page
    Timer { running: Native.env("ORBIT_DROP_SCROLL") === "1"; interval: 900; onTriggered: scr.contentY = Math.max(0, scr.contentHeight - scr.height) }

    Component.onCompleted: {
        load();
        var t = Native.env("ORBIT_DROP_PATHS");
        if (t) addPaths(t.split(":"));
        var m = Native.env("ORBIT_DROP_TEXT");
        if (m) msg.text = m;
    }
    Connections { target: Sys; function onAppArgsChanged() { dr.load(); } }

    // ───────────────────────── main ─────────────────────────
    Screen {
        id: scr
        anchors.fill: parent
        visible: dr.page === "main"
        gap: Theme.s5

        ScreenHead {
            title: "Drop"
            Btn { kind: "ghost"; icon: "refresh"; enabled: dc.online; onClicked: dr.scan() }
            Btn { kind: "ghost"; icon: "settings"; onClicked: dr.page = "settings" }
        }
        Row {
            width: parent.width
            spacing: 10
            Dot { anchors.verticalCenter: parent.verticalCenter; tone: !dc.online ? "" : dc.settings.receive ? "accent" : "warn"; pulse: dc.online && !!dc.settings.receive }
            Txt {
                width: parent.width - 20
                anchors.verticalCenter: parent.verticalCenter
                color: Theme.text2
                font.pixelSize: Theme.tSm
                lines: 2
                text: !dc.ready ? "Starting Drop…" : !dc.online ? "Drop is not running on this tablet (orbit-drop on port 53317)." : dc.settings.receive ? "Visible as “" + dc.settings.alias + "”. Nearby phones and computers with LocalSend can send here." : "Visible as “" + dc.settings.alias + "”. Receiving is off."
            }
        }

        // an incoming request the person put aside
        Card {
            visible: !!dr.incoming && dr.dismissed === dr.incoming.id
            width: parent.width
            implicitHeight: 72
            border.color: Theme.accent
            RowLayout {
                anchors.fill: parent
                anchors.leftMargin: Theme.s4
                anchors.rightMargin: Theme.s3
                spacing: 12
                Dot { tone: "accent"; pulse: true }
                Txt { Layout.fillWidth: true; lines: 2; text: dr.incoming ? dr.incoming.from.alias + (dr.incoming.text !== null ? " wants to send a message." : " wants to send " + dr.incoming.count + (dr.incoming.count === 1 ? " file." : " files.")) : "" }
                Btn { kind: "accent"; text: "Review"; onClicked: dr.dismissed = "" }
            }
        }

        Grid {
            id: cols
            width: parent.width
            columns: dr.wide ? 2 : 1
            columnSpacing: Theme.s6
            rowSpacing: Theme.s5
            readonly property real colW: dr.wide ? (width - columnSpacing) / 2 : width

            // ─── left: what to send, and where ───
            Column {
                width: cols.colW
                spacing: Theme.s5

                SectionHead {
                    title: "Nearby"
                    extra: dc.peers.length ? String(dc.peers.length) : ""
                    DotLoader { visible: dc.online && dr.scanning && dc.peers.length > 0; size: 5; anchors.verticalCenter: parent.verticalCenter }
                }
                Card {
                    visible: dc.online && dc.peers.length === 0
                    width: parent.width
                    implicitHeight: look.implicitHeight + 2 * Theme.s6
                    Column {
                        id: look
                        anchors.centerIn: parent
                        width: parent.width - 2 * Theme.s5
                        spacing: Theme.s3
                        DotLoader { anchors.horizontalCenter: parent.horizontalCenter; size: 9 }
                        Txt { width: parent.width; horizontalAlignment: Text.AlignHCenter; text: "Looking for devices on this Wi-Fi."; font.weight: Font.Medium }
                        Txt { width: parent.width; horizontalAlignment: Text.AlignHCenter; color: Theme.text3; font.pixelSize: Theme.tSm; text: "Open LocalSend on the phone or computer, on the same network." }
                        Btn { anchors.horizontalCenter: parent.horizontalCenter; small: true; kind: "ghost"; text: "Add by address"; onClicked: dr.page = "settings" }
                    }
                }
                Empty { visible: dc.ready && !dc.online; text: "Drop is not running. Nearby devices will show here once it starts." }
                Flow {
                    visible: dc.peers.length > 0
                    width: parent.width
                    spacing: 10
                    Repeater {
                        model: dc.peers
                        PeerCapsule {
                            required property var modelData
                            peer: modelData
                            armed: dr.hasSomething
                            busy: dr.busyWith(modelData)
                            width: Math.min(implicitWidth, cols.colW)
                            onTapped: dr.sendTo(modelData)
                            onDropped: dr.sendTo(modelData)
                        }
                    }
                }
                Txt {
                    visible: dc.peers.length > 0
                    width: parent.width
                    color: Theme.text3
                    font.pixelSize: Theme.tXs
                    text: dr.hasSomething ? "Tap a device, or drag the bundle onto it." : "Choose files or write a message, then tap a device."
                }

                SectionHead { title: "To send"; extra: dr.paths.length ? dr.paths.length + (dr.paths.length === 1 ? " file" : " files") : "" }
                Card {
                    width: parent.width
                    implicitHeight: tray.implicitHeight + 2 * Theme.s4
                    Column {
                        id: tray
                        x: Theme.s4; y: Theme.s4
                        width: parent.width - 2 * Theme.s4
                        spacing: Theme.s3
                        Flow {
                            visible: dr.paths.length > 0
                            width: parent.width
                            spacing: 8
                            Repeater {
                                model: dr.pathInfo
                                Rectangle {
                                    required property var modelData
                                    height: 40
                                    width: Math.min(tray.width, fr.implicitWidth + 18)
                                    radius: 20
                                    color: Theme.surface2
                                    Row {
                                        id: fr
                                        x: 12
                                        anchors.verticalCenter: parent.verticalCenter
                                        spacing: 8
                                        Icon { name: F.fileIcon(modelData); size: 16; color: Theme.text2; anchors.verticalCenter: parent.verticalCenter }
                                        Txt { text: modelData.name; lines: 1; width: Math.min(implicitWidth, tray.width - 120); font.pixelSize: Theme.tSm; anchors.verticalCenter: parent.verticalCenter }
                                        MonoLabel { text: F.size(modelData.size); anchors.verticalCenter: parent.verticalCenter }
                                        Item {
                                            width: 22; height: 22
                                            anchors.verticalCenter: parent.verticalCenter
                                            Icon { anchors.centerIn: parent; name: "x"; size: 14; color: Theme.text3 }
                                            MouseArea { anchors.fill: parent; anchors.margins: -11; onClicked: dr.removePath(modelData.path) }
                                        }
                                    }
                                }
                            }
                        }
                        Input { id: msg; width: parent.width; placeholderText: "A message or a link (optional)" }
                        Flow {
                            width: parent.width
                            spacing: 10
                            Btn { icon: "plus"; text: dr.paths.length ? "Add files" : "Choose files"; kind: dr.paths.length ? "" : "primary"; onClicked: dr.page = "pick" }
                            // the bundle: drag it onto a device below (or tap the device)
                            Rectangle {
                                id: bundle
                                visible: dr.hasSomething && dc.peers.length > 0
                                height: 44
                                width: bl.implicitWidth + 32
                                radius: 22
                                color: Theme.strong
                                property bool dragging: bdrag.drag.active
                                Drag.active: bdrag.drag.active
                                Drag.keys: ["orbit-drop"]
                                Drag.hotSpot.x: width / 2
                                Drag.hotSpot.y: height / 2
                                z: dragging ? 50 : 0
                                Row {
                                    id: bl
                                    anchors.centerIn: parent
                                    spacing: 8
                                    Repeater { model: 3; Rectangle { width: 6; height: 6; radius: 3; color: Theme.accent; anchors.verticalCenter: parent.verticalCenter } }
                                    Txt { text: bundle.dragging ? "Drop on a device" : "Drag to a device"; color: Theme.strongInk; font.pixelSize: Theme.tSm + 1; font.weight: Font.Medium }
                                }
                                MouseArea {
                                    id: bdrag
                                    anchors.fill: parent
                                    drag.target: bundle
                                    property real ox: 0
                                    property real oy: 0
                                    onPressed: { ox = bundle.x; oy = bundle.y; }
                                    onReleased: { bundle.Drag.drop(); bundle.x = ox; bundle.y = oy; }
                                }
                            }
                            Btn { visible: dr.hasSomething; kind: "ghost"; text: "Clear"; onClicked: { dr.paths = []; msg.text = ""; } }
                        }
                    }
                }

                // ─── your own computers, through the hub ───
                SectionHead { visible: !!Store.token; title: "Your computers · via hub" }
                Card {
                    visible: !!Store.token
                    width: parent.width
                    implicitHeight: hc.implicitHeight
                    Column {
                        id: hc
                        width: parent.width
                        Row1 {
                            visible: dr.helpers.length === 0
                            tappable: false
                            last: true
                            Txt { Layout.fillWidth: true; color: Theme.text3; font.pixelSize: Theme.tSm; text: "Pair a Mac or PC with orbit-helper to send it links and clipboard text." }
                        }
                        Repeater {
                            model: dr.helpers
                            Row1 {
                                id: hr
                                required property var modelData
                                required property int index
                                readonly property var d: modelData
                                readonly property bool canClip: d.capabilities.indexOf("clipboard") >= 0
                                readonly property bool canLink: d.capabilities.indexOf("open_url") >= 0
                                tappable: false
                                last: index === dr.helpers.length - 1
                                opacity: d.online ? 1 : 0.65
                                Icon { name: "laptop"; size: 20; color: Theme.text2 }
                                Column {
                                    Layout.fillWidth: true
                                    spacing: 2
                                    Txt { width: parent.width; text: hr.d.name; lines: 1; font.weight: Font.Medium }
                                    MonoLabel { width: parent.width; text: ({ macos: "macOS", windows: "Windows", linux: "Linux" }[hr.d.platform] || hr.d.platform) + " · " + (hr.d.online ? "online" : "offline") }
                                }
                                Btn {
                                    visible: hr.canLink && F.isUrl(dr.message)
                                    small: true
                                    icon: "external"
                                    text: dr.width < 560 ? "" : "Open link"
                                    enabled: hr.d.online
                                    onClicked: Store.deviceAction(hr.d, "open_url", { url: dr.message })
                                }
                                Btn {
                                    visible: hr.canClip
                                    small: true
                                    icon: "copy"
                                    text: dr.width < 560 ? "" : "Copy there"
                                    enabled: hr.d.online && dr.message !== ""
                                    onClicked: Store.deviceAction(hr.d, "clipboard.set", { text: dr.message })
                                }
                            }
                        }
                    }
                }
                Flow {
                    visible: !!Store.token && dr.helpers.length > 0
                    width: parent.width
                    spacing: 10
                    Btn {
                        small: true
                        kind: "ghost"
                        icon: "clipboard"
                        text: "Paste from computer"
                        onClicked: Store.api("GET", "/clipboard").then(function (r) {
                            if (r && r.text) { msg.text = r.text; Store.toast("success", "Clipboard from your computer"); }
                            else Store.toast("info", "No clipboard from your computers in the last 10 minutes.");
                        }, function (e) { Store.toast("urgent", e.message); })
                    }
                    Txt { visible: dr.message === ""; height: 34; verticalAlignment: Text.AlignVCenter; color: Theme.text3; font.pixelSize: Theme.tXs; text: "Type a link or text above to send it to a computer." }
                }
            }

            // ─── right: transfers and what arrived ───
            Column {
                width: cols.colW
                spacing: Theme.s5

                SectionHead {
                    title: "Transfers"
                    link: dc.transfers.some(function (x) { return !F.active(x); }) ? "Clear" : ""
                    onLinkClicked: dc.act("POST", "/transfers/clear", {})
                }
                Empty { visible: dc.transfers.length === 0; text: "No transfers yet." }
                Repeater {
                    model: dc.transfers.slice(0, 8)
                    Card {
                        id: tc
                        required property var modelData
                        readonly property var t: modelData
                        readonly property bool live: F.active(t)
                        width: parent.width
                        implicitHeight: tcol.implicitHeight + 2 * Theme.s4
                        Column {
                            id: tcol
                            x: Theme.s4; y: Theme.s4
                            width: parent.width - 2 * Theme.s4
                            spacing: 10
                            RowLayout {
                                width: parent.width
                                spacing: 12
                                Rectangle {
                                    width: 40; height: 40; radius: 20
                                    color: tc.t.state === "done" ? Theme.successSoft : tc.t.state === "failed" || tc.t.state === "declined" ? Theme.urgentSoft : Theme.accentSoft
                                    Icon { anchors.centerIn: parent; name: tc.t.state === "done" ? "check" : "send"; size: 18; color: tc.t.state === "done" ? Theme.success : tc.t.state === "failed" || tc.t.state === "declined" ? Theme.urgent : Theme.accent; rotation: tc.t.direction === "in" && tc.t.state !== "done" ? 180 : 0 }
                                }
                                Column {
                                    Layout.fillWidth: true
                                    spacing: 2
                                    Txt { width: parent.width; text: tc.t.name; lines: 1; font.weight: Font.Medium }
                                    MonoLabel { width: parent.width; text: (tc.t.direction === "out" ? "To " : "From ") + tc.t.peer + (tc.t.count > 1 ? " · " + tc.t.count + " files" : "") }
                                }
                                Btn { visible: tc.live; small: true; kind: "ghost"; icon: "x"; onClicked: dc.act("POST", "/transfers/" + tc.t.id + "/cancel", {}) }
                            }
                            LineProgress {
                                visible: tc.live
                                width: parent.width
                                waiting: tc.t.state === "waiting" || tc.t.state === "preparing"
                                value: tc.t.total > 0 ? tc.t.done / tc.t.total : 0
                            }
                            Txt { width: parent.width; text: F.transferLine(tc.t); color: tc.t.state === "failed" || tc.t.state === "declined" ? Theme.urgent : Theme.text3; font.pixelSize: Theme.tXs; lines: 2 }
                        }
                    }
                }

                SectionHead {
                    title: "Received"
                    extra: dc.received.length ? String(dc.received.length) : ""
                    link: dc.received.length ? "Clear list" : ""
                    onLinkClicked: dc.act("POST", "/received/clear", {})
                }
                Empty { visible: dc.received.length === 0; text: "Nothing received yet." }
                Card {
                    visible: dc.received.length > 0
                    width: parent.width
                    implicitHeight: rc.implicitHeight
                    Column {
                        id: rc
                        width: parent.width
                        Repeater {
                            model: dc.received.slice(0, 12)
                            Row1 {
                                id: rr
                                required property var modelData
                                required property int index
                                readonly property var r: modelData
                                last: index === Math.min(11, dc.received.length - 1)
                                onClicked: r.kind === "text" ? (dc.copyText(r.text), Store.toast("success", "Copied")) : Sys.openFile(r.path)
                                Rectangle {
                                    width: 40; height: 40; radius: 12
                                    color: Theme.surface2
                                    Icon { anchors.centerIn: parent; name: F.fileIcon(rr.r); size: 18; color: Theme.text2 }
                                }
                                Column {
                                    Layout.fillWidth: true
                                    spacing: 2
                                    Txt { width: parent.width; text: rr.r.kind === "text" ? rr.r.text : rr.r.name; lines: rr.r.kind === "text" ? 2 : 1; font.weight: rr.r.kind === "text" ? Font.Normal : Font.Medium }
                                    MonoLabel { width: parent.width; text: "From " + rr.r.from + (rr.r.kind === "text" ? "" : " · " + F.size(rr.r.size)) + " · " + T.relative(new Date(rr.r.at).toISOString(), Store.now) }
                                }
                                Btn { visible: rr.r.kind === "text" && F.isUrl(rr.r.text); small: true; kind: "ghost"; icon: "external"; onClicked: Store.device("POST", "/apps/web", { url: rr.r.text.trim() }).then(null, function (e) { Store.toast("urgent", e.message); }) }
                                Icon { visible: rr.r.kind === "text"; name: "copy"; size: 16; color: Theme.text3 }
                            }
                        }
                    }
                }
                Txt { visible: dc.online; width: parent.width; color: Theme.text3; font.pixelSize: Theme.tXs; text: "Saved in " + (dc.settings.dest || "").replace(Files.home, "~") + "." }
            }
        }
    }

    // ───────────────────────── pages ─────────────────────────
    Loader {
        id: picker
        anchors.fill: parent
        active: dr.page === "pick"
        sourceComponent: FilePicker {
            picked: dr.paths.slice()
            onCancelled: { dr.page = "main"; dr.pendingPeer = ""; }
            onDone: function (ps) {
                dr.paths = ps;
                dr.page = "main";
                if (dr.pendingPeer) {
                    var p = dc.peers.filter(function (x) { return x.fingerprint === dr.pendingPeer; })[0];
                    dr.pendingPeer = "";
                    if (p) dr.sendTo(p);
                }
            }
        }
    }
    Loader {
        anchors.fill: parent
        active: dr.page === "settings"
        sourceComponent: DropSettings { client: dc; onClosed: dr.page = "main" }
    }

    IncomingSheet {
        visible: !!dr.incoming && dr.dismissed !== dr.incoming.id
        req: dr.incoming
        client: dc
        onClosed: if (dr.incoming) dr.dismissed = dr.incoming.id
    }
}
