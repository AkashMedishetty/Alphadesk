import QtQuick
import QtQuick.Layouts
import Orbit
import "../js/media.js" as M

// Videos: films from ~/Videos, Downloads, DCIM and USB drives with first-frame thumbnails (ffmpeg,
// else a flat placeholder). Plays in Orbit (Qt Multimedia, media/VideoStage.qml) or in mpv: a full
// screen Wayland window with the hardware decoder (orbit-device POST /apps/mpv), better for large
// files. "Play a link" sends a URL to mpv (YouTube needs yt-dlp on the tablet). mpv closes itself
// at the end and Orbit comes back; the power button also brings Orbit back.
Item {
    id: vd
    property string filter: Native.load("videos.filter") || "all"
    property string engine: Native.load("videos.engine") || "orbit"     // orbit | mpv
    property string playing: ""                                          // path in the Orbit player
    property bool linkOpen: false
    property var links: Store.parse(Native.load("videos.links")) || []
    property var mpvWindow: null                                         // {id, title} while mpv runs
    readonly property int pad: width >= 640 ? Theme.s7 : Theme.s4

    function back() {
        if (linkOpen) { linkOpen = false; return true; }
        if (playing) { stage.item ? stage.item.close() : (playing = ""); return true; }
        return false;
    }

    readonly property var all: Media.video
    readonly property var sources: {
        var c = {};
        all.forEach(function (f) { var s = M.sourceOf(f.path, Files.home); c[s] = (c[s] || 0) + 1; });
        return c;
    }
    readonly property var chips: {
        var out = [["all", "All", all.length]];
        [["videos", "Videos"], ["downloads", "Downloads"], ["camera", "Camera"], ["usb", "USB drive"]].forEach(function (x) {
            if (vd.sources[x[0]]) out.push([x[0], x[1], vd.sources[x[0]]]);
        });
        return out;
    }
    readonly property var videos: filter === "all" || !sources[filter] ? all : all.filter(function (f) { return M.sourceOf(f.path, Files.home) === vd.filter; })
    function setEngine(e) { engine = e; Native.save("videos.engine", e); }

    function open(path) {
        if (engine === "mpv") mpv({ path: path });
        else playing = path;
    }
    function mpv(body) {
        Media.pause();
        Store.device("POST", "/apps/mpv", body).then(function () {
            Store.toast("info", "Playing in mpv. Orbit comes back when it ends, or press the power button.");
            checkMpv();
        }, function (e) { Store.toast("urgent", e.message); });
    }
    function stopMpv() {
        Store.device("POST", "/apps/mpv", { stop: true }).then(function () { vd.mpvWindow = null; }, function (e) { Store.toast("urgent", e.message); });
    }
    function checkMpv() {
        Store.device("GET", "/apps/windows").then(function (r) {
            var w = (r.windows || []).filter(function (x) { return x.appId === "mpv"; })[0];
            vd.mpvWindow = w || null;
        }, function () { vd.mpvWindow = null; });
    }
    function playLink(url) {
        url = url.trim();
        if (!/^https?:\/\//i.test(url)) { Store.toast("warn", "Links start with http:// or https://"); return; }
        links = [url].concat(links.filter(function (l) { return l !== url; })).slice(0, 5);
        Native.save("videos.links", JSON.stringify(links));
        linkOpen = false;
        mpv({ url: url });
    }

    function openArgs() {
        var a = Sys.appArgs.videos;
        if (!a || !a.path) return;
        Sys.setArgs("videos", null);
        playing = a.path;
    }
    Connections { target: Sys; function onAppArgsChanged() { vd.openArgs(); } }
    Component.onCompleted: {
        Qt.callLater(function () { Media.scan("video"); });
        openArgs();
        if (Native.env("ORBIT_TEST_VIDEOS") === "link") linkOpen = true;
    }
    onVisibleChanged: if (visible) { Media.scan("video"); checkMpv(); }

    // ═══════════════ library ═══════════════
    Column {
        id: head
        x: vd.pad; y: vd.pad - 8
        width: parent.width - 2 * vd.pad
        spacing: Theme.s4
        ScreenHead {
            title: "Videos"
            MediaBtn { small: true; icon: "link"; text: vd.width >= 480 ? "Play a link" : ""; onClicked: vd.linkOpen = true }
            MediaBtn { small: true; kind: "ghost"; icon: "refresh"; onClicked: Media.scan("video", true) }
        }
        Flickable {
            width: parent.width
            height: 38
            contentWidth: chipRow.implicitWidth
            clip: true
            boundsBehavior: Flickable.StopAtBounds
            Row {
                id: chipRow
                spacing: Theme.s2
                Repeater {
                    model: vd.chips
                    Chip { required property var modelData; text: modelData[1]; count: String(modelData[2]); checked: vd.filter === modelData[0] || (modelData[0] === "all" && !vd.sources[vd.filter]); onClicked: { vd.filter = modelData[0]; Native.save("videos.filter", vd.filter); } }
                }
                Rectangle { width: 1; height: 26; color: Theme.line2; anchors.verticalCenter: parent.verticalCenter }
                MonoLabel { text: "Play in"; anchors.verticalCenter: parent.verticalCenter }
                Chip { text: "Orbit"; checked: vd.engine === "orbit"; onClicked: vd.setEngine("orbit") }
                Chip { text: "mpv"; checked: vd.engine === "mpv"; onClicked: vd.setEngine("mpv") }
            }
        }
        // mpv running on its own screen
        Card {
            visible: !!vd.mpvWindow
            width: parent.width
            height: 64
            RowLayout {
                anchors.fill: parent
                anchors.leftMargin: Theme.s4
                anchors.rightMargin: Theme.s3
                spacing: Theme.s3
                Dot { tone: "accent"; pulse: true }
                Txt { Layout.fillWidth: true; lines: 1; text: "mpv is playing " + (vd.mpvWindow ? vd.mpvWindow.title.replace(/ - mpv$/, "") : ""); font.weight: Font.Medium }
                MediaBtn { small: true; text: "Show"; onClicked: Store.device("POST", "/apps/focus", { id: vd.mpvWindow.id }).then(null, function (e) { Store.toast("urgent", e.message); }) }
                MediaBtn { small: true; kind: "ghost"; icon: "stop"; text: "Stop"; onClicked: vd.stopMpv() }
            }
        }
    }
    Empty {
        visible: vd.videos.length === 0
        anchors.top: head.bottom
        anchors.topMargin: Theme.s6
        x: vd.pad
        width: parent.width - 2 * vd.pad
        icon: "film"
        text: "No videos yet. Copy them to the Videos folder, plug in a USB drive, or play a link."
    }
    GridView {
        id: grid
        anchors.top: head.bottom
        anchors.topMargin: Theme.s4
        anchors.bottom: parent.bottom
        x: vd.pad - Theme.s2
        width: parent.width - 2 * vd.pad + 2 * Theme.s2
        clip: true
        readonly property int cols: Math.max(width >= 400 ? 2 : 1, Math.floor(width / 250))
        cellWidth: width / cols
        cellHeight: (cellWidth - 2 * Theme.s2) * 9 / 16 + 76
        model: vd.videos
        boundsBehavior: Flickable.StopAtBounds
        footer: Item { width: 1; height: Theme.s6 }
        delegate: Item {
            id: cellItem
            required property var modelData
            readonly property var t: { void Media.tagsRev; return Media.tag(modelData.path) || {}; }
            width: grid.cellWidth
            height: grid.cellHeight
            Column {
                id: tile
                x: Theme.s2
                width: parent.width - 2 * Theme.s2
                spacing: Theme.s2
                Rectangle {
                    width: parent.width
                    height: width * 9 / 16
                    radius: Theme.r
                    color: Theme.dark ? Theme.surface2 : Theme.violet
                    Image {
                        id: thumb
                        anchors.fill: parent
                        source: cellItem.t.art || ""
                        sourceSize.width: 480
                        fillMode: Image.PreserveAspectCrop
                        asynchronous: true
                        clip: true
                    }
                    // rounded corners over the thumbnail (flat mask in the ground colour)
                    Rectangle {
                        visible: thumb.status === Image.Ready
                        anchors.fill: parent; anchors.margins: -parent.radius
                        radius: parent.radius * 2
                        color: "transparent"
                        border.width: parent.radius
                        border.color: Theme.bg
                    }
                    MediaIcon { visible: thumb.status !== Image.Ready; anchors.centerIn: parent; name: "film"; size: 34; color: Theme.warm; opacity: 0.85 }
                    Rectangle {
                        visible: !!cellItem.t.dur
                        anchors.right: parent.right; anchors.bottom: parent.bottom; anchors.margins: Theme.s2
                        width: durL.implicitWidth + 16; height: 22; radius: 11
                        color: Theme.ink
                        MonoLabel { id: durL; anchors.centerIn: parent; text: M.dur(cellItem.t.dur || 0); color: Theme.warm }
                    }
                }
                Column {
                    width: parent.width
                    spacing: 2
                    Txt { width: parent.width; text: M.prettyName(cellItem.modelData.path); lines: 1; font.weight: Font.Medium }
                    MonoLabel {
                        width: parent.width
                        text: M.sourceOf(cellItem.modelData.path, Files.home).replace("usb", "USB drive") + " · " + M.size(cellItem.modelData.size)
                              + (cellItem.t.h ? " · " + Math.min(cellItem.t.w, cellItem.t.h) + "p" : "")
                    }
                }
            }
            Press { target: tile; onClicked: vd.open(cellItem.modelData.path) }
        }
    }

    // ═══════════════ player ═══════════════
    Loader {
        id: stage
        anchors.fill: parent
        z: 10
        active: vd.playing !== ""
        source: "../media/VideoStage.qml"
        onLoaded: item.path = vd.playing
        onStatusChanged: if (status === Loader.Error) { Store.toast("urgent", "The Orbit player needs Qt Multimedia. Playing in mpv."); var p = vd.playing; vd.playing = ""; vd.mpv({ path: p }); }
        Connections {
            target: stage.item
            function onClosed() { vd.playing = ""; }
            function onToMpv(p) { vd.playing = ""; vd.mpv({ path: p }); }
        }
    }
    onPlayingChanged: if (stage.item && playing) stage.item.path = playing

    // ═══════════════ play a link ═══════════════
    Sheet {
        visible: vd.linkOpen
        title: "Play a link"
        onClosed: vd.linkOpen = false
        Field {
            label: "Video address"
            hint: "Plays full screen in mpv. YouTube links need yt-dlp on the tablet."
            Input { id: linkIn; placeholderText: "https://"; inputMethodHints: Qt.ImhUrlCharactersOnly | Qt.ImhNoAutoUppercase; onAccepted: vd.playLink(text) }
        }
        Row {
            spacing: Theme.s2
            MediaBtn { kind: "primary"; icon: "play"; text: "Play in mpv"; enabled: /^https?:\/\/\S+/i.test(linkIn.text.trim()); onClicked: vd.playLink(linkIn.text) }
            MediaBtn { text: "Cancel"; onClicked: vd.linkOpen = false }
        }
        SectionHead { visible: vd.links.length > 0; title: "Recent links" }
        Card {
            visible: vd.links.length > 0
            width: parent.width
            height: lcol.implicitHeight
            Column {
                id: lcol
                width: parent.width
                Repeater {
                    model: vd.links
                    Row1 {
                        required property string modelData
                        required property int index
                        last: index === vd.links.length - 1
                        minH: 52
                        MediaIcon { name: "link"; size: 16; color: Theme.text3 }
                        Txt { Layout.fillWidth: true; text: modelData.replace(/^https?:\/\/(www\.)?/, ""); lines: 1; font.pixelSize: Theme.tSm + 1 }
                        MediaIcon { name: "play"; size: 16; color: Theme.accent }
                        onClicked: vd.playLink(modelData)
                    }
                }
            }
        }
    }
}
