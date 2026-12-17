import QtQuick
import QtQuick.Layouts
import Orbit
import "../js/media.js" as M

// Music: songs from ~/Music, Downloads and USB drives, by Songs / Albums / Artists; album and
// artist pages; the now-playing screen (art or the violet square with the PhE dots, a
// line-and-dot seek bar, capsule controls) and the queue. Playback lives in the Media singleton,
// so music keeps playing when the app is closed (mini player on Home, lock screen, control centre).
Item {
    id: mu
    property string tab: Native.load("music.tab") || "songs"
    property var stack: []                       // [{view: "album"|"artist"|"now", key}]
    readonly property var page: stack.length ? stack[stack.length - 1] : { view: "library", key: "" }
    property bool queueOpen: false
    readonly property int pad: width >= 640 ? Theme.s7 : Theme.s4
    readonly property bool wide: width >= 720

    function push(view, key) { stack = stack.concat([{ view: view, key: key || "" }]); queueOpen = false; }
    function back() {
        if (queueOpen) { queueOpen = false; return true; }
        if (stack.length) { stack = stack.slice(0, -1); return true; }
        return false;
    }
    function setTab(t) { tab = t; Native.save("music.tab", t); }

    // ─── the library, from Media.audio + tags ───
    readonly property var songs: {
        void Media.tagsRev;
        return Media.audio.map(function (f) {
            var i = Media.info(f.path);
            return { path: f.path, title: i.title, artist: i.artist, album: i.album, track: i.track, dur: i.dur, art: i.art };
        }).sort(function (a, b) { return a.title.localeCompare(b.title); });
    }
    readonly property var albums: {
        var by = {}, out = [];
        songs.forEach(function (s) {
            var a = by[s.album];
            if (!a) { a = by[s.album] = { key: s.album, album: s.album, artist: s.artist, art: "", tracks: [], dur: 0 }; out.push(a); }
            if (a.artist !== s.artist) a.artist = "Various artists";
            if (!a.art && s.art) a.art = s.art;
            a.tracks.push(s);
            a.dur += s.dur;
        });
        out.forEach(function (a) { a.tracks.sort(function (x, y) { return (x.track || 999) - (y.track || 999) || x.title.localeCompare(y.title); }); });
        return out.sort(function (x, y) { return (x.album === "Unknown album") - (y.album === "Unknown album") || x.album.localeCompare(y.album); });
    }
    readonly property var artists: {
        var by = {}, out = [];
        songs.forEach(function (s) {
            var a = by[s.artist];
            if (!a) { a = by[s.artist] = { key: s.artist, name: s.artist, art: "", tracks: [], albums: {} }; out.push(a); }
            if (!a.art && s.art) a.art = s.art;
            a.tracks.push(s);
            a.albums[s.album] = true;
        });
        return out.sort(function (x, y) { return (x.name === "Unknown artist") - (y.name === "Unknown artist") || x.name.localeCompare(y.name); });
    }
    function albumOf(key) { for (var i = 0; i < albums.length; i++) if (albums[i].key === key) return albums[i]; return null; }
    function artistOf(key) { for (var i = 0; i < artists.length; i++) if (artists[i].key === key) return artists[i]; return null; }
    function paths(list) { return list.map(function (s) { return s.path; }); }
    function playList(list, i) { Media.play(paths(list), i); }

    // ─── opened from Files: play that file, queued with the rest of its folder ───
    function openArgs() {
        var a = Sys.appArgs.music;
        if (!a || !a.path) return;
        Sys.setArgs("music", null);
        Media.scan("audio", true);
        var dir = M.folder(a.path);
        var inDir = Media.audio.filter(function (f) { return M.folder(f.path) === dir; }).map(function (f) { return f.path; }).sort();
        if (inDir.indexOf(a.path) < 0) inDir = [a.path];
        Media.play(inDir, inDir.indexOf(a.path));
        stack = [{ view: "now", key: "" }];
    }
    Connections { target: Sys; function onAppArgsChanged() { mu.openArgs(); } }
    Component.onCompleted: {
        Qt.callLater(function () { Media.scan("audio"); });
        openArgs();
        var t = Native.env("ORBIT_TEST_MUSIC");      // screenshot tests: open a page
        if (t === "queue") queueOpen = true;
        else if (t.indexOf("tab:") === 0) tab = t.slice(4);
        else if (t) push(t.split(":")[0], t.split(":")[1]);
    }
    onVisibleChanged: if (visible) Media.scan("audio")

    // ═══════════════ library ═══════════════
    Item {
        id: library
        anchors.fill: parent
        visible: mu.page.view === "library"

        Column {
            id: head
            x: mu.pad; y: mu.pad - 8
            width: parent.width - 2 * mu.pad
            spacing: Theme.s4
            ScreenHead {
                title: "Music"
                MediaBtn { small: true; icon: "shuffle"; text: mu.width >= 480 ? "Shuffle all" : ""; enabled: mu.songs.length > 0 && Media.available; onClicked: Media.playShuffled(mu.paths(mu.songs)) }
                MediaBtn { small: true; kind: "ghost"; icon: "refresh"; onClicked: { Media.scan("audio", true); Store.toast("info", mu.songs.length + " songs"); } }
            }
            RowLayout {
                width: parent.width
                spacing: Theme.s2
                Repeater {
                    model: [["songs", "Songs"], ["albums", "Albums"], ["artists", "Artists"]]
                    Chip { required property var modelData; text: modelData[1]; checked: mu.tab === modelData[0]; onClicked: mu.setTab(modelData[0]) }
                }
                Item { Layout.fillWidth: true }
                MonoLabel {
                    visible: mu.width >= 420
                    text: mu.tab === "songs" ? mu.songs.length + " songs" : mu.tab === "albums" ? mu.albums.length + " albums" : mu.artists.length + " artists"
                }
            }
            Pill { visible: !Media.available; tone: "warn"; dot: true; text: "Playback needs Qt Multimedia on this tablet" }
        }

        Empty {
            visible: mu.songs.length === 0
            anchors.top: head.bottom
            anchors.topMargin: Theme.s6
            x: mu.pad
            width: parent.width - 2 * mu.pad
            icon: "music"
            text: "No music yet. Copy songs to the Music folder or plug in a USB drive."
        }

        // songs
        ListView {
            id: songList
            visible: mu.tab === "songs"
            anchors.top: head.bottom
            anchors.topMargin: Theme.s3
            anchors.bottom: parent.bottom
            width: parent.width
            clip: true
            model: mu.songs
            boundsBehavior: Flickable.StopAtBounds
            footer: Item { width: 1; height: Media.active ? 100 : 24 }
            delegate: SongRow {
                required property var modelData
                required property int index
                x: mu.pad
                width: songList.width - 2 * mu.pad
                song: modelData
                onClicked: mu.playList(mu.songs, index)
            }
        }

        // albums
        GridView {
            id: albumGrid
            visible: mu.tab === "albums"
            anchors.top: head.bottom
            anchors.topMargin: Theme.s4
            anchors.bottom: parent.bottom
            x: mu.pad - Theme.s2
            width: parent.width - 2 * mu.pad + 2 * Theme.s2
            clip: true
            readonly property int cols: Math.max(2, Math.floor(width / 200))
            cellWidth: width / cols
            cellHeight: cellWidth + 58
            model: mu.albums
            boundsBehavior: Flickable.StopAtBounds
            footer: Item { width: 1; height: Media.active ? 100 : 24 }
            delegate: Item {
                required property var modelData
                width: albumGrid.cellWidth
                height: albumGrid.cellHeight
                Column {
                    id: tile
                    x: Theme.s2
                    width: parent.width - 2 * Theme.s2
                    spacing: 8
                    MediaArt { width: parent.width; height: width; source: modelData.art; maskColor: Theme.bg }
                    Column {
                        width: parent.width
                        Txt { width: parent.width; text: modelData.album; lines: 1; font.pixelSize: Theme.tSm + 1; font.weight: Font.Medium }
                        Txt { width: parent.width; text: modelData.artist + " · " + modelData.tracks.length; lines: 1; color: Theme.text2; font.pixelSize: Theme.tXs + 1 }
                    }
                }
                Press { target: tile; onClicked: mu.push("album", modelData.key) }
            }
        }

        // artists
        ListView {
            id: artistList
            visible: mu.tab === "artists"
            anchors.top: head.bottom
            anchors.topMargin: Theme.s3
            anchors.bottom: parent.bottom
            width: parent.width
            clip: true
            model: mu.artists
            boundsBehavior: Flickable.StopAtBounds
            footer: Item { width: 1; height: Media.active ? 100 : 24 }
            delegate: Row1 {
                required property var modelData
                x: mu.pad
                width: artistList.width - 2 * mu.pad
                minH: 68
                padH: 4
                MediaArt { Layout.preferredWidth: 48; Layout.preferredHeight: 48; radius: 24; source: modelData.art; maskColor: Theme.bg; decode: 120 }
                Column {
                    Layout.fillWidth: true
                    spacing: 2
                    Txt { width: parent.width; text: modelData.name; lines: 1; font.weight: Font.Medium }
                    Txt {
                        width: parent.width; lines: 1; color: Theme.text2; font.pixelSize: Theme.tSm
                        text: modelData.tracks.length + (modelData.tracks.length === 1 ? " song" : " songs") + " · " + Object.keys(modelData.albums).length + (Object.keys(modelData.albums).length === 1 ? " album" : " albums")
                    }
                }
                MediaIcon { name: "chevron"; size: 18; color: Theme.text3 }
                onClicked: mu.push("artist", modelData.key)
            }
        }
    }

    // ═══════════════ album / artist page ═══════════════
    Flickable {
        id: detail
        anchors.fill: parent
        visible: mu.page.view === "album" || mu.page.view === "artist"
        readonly property bool isAlbum: mu.page.view === "album"
        readonly property var item: isAlbum ? mu.albumOf(mu.page.key) : mu.artistOf(mu.page.key)
        readonly property var tracks: item ? item.tracks : []
        clip: true
        contentHeight: dcol.implicitHeight + mu.pad + (Media.active ? 100 : 32)
        boundsBehavior: Flickable.StopAtBounds
        onItemChanged: contentY = 0
        Column {
            id: dcol
            x: mu.pad; y: mu.pad - 8
            width: parent.width - 2 * mu.pad
            spacing: Theme.s5
            MediaBtn { kind: "ghost"; icon: "back"; text: "Music"; small: true; onClicked: mu.back() }
            GridLayout {
                width: parent.width
                columns: mu.width >= 520 ? 2 : 1
                columnSpacing: Theme.s6
                rowSpacing: Theme.s4
                MediaArt {
                    Layout.preferredWidth: mu.width >= 520 ? 180 : Math.min(240, dcol.width)
                    Layout.preferredHeight: Layout.preferredWidth
                    radius: detail.isAlbum ? Theme.r : Layout.preferredWidth / 2
                    source: detail.item ? detail.item.art : ""
                    maskColor: Theme.bg
                }
                Column {
                    Layout.fillWidth: true
                    Layout.alignment: Qt.AlignBottom
                    spacing: Theme.s2
                    MonoLabel { text: detail.isAlbum ? "Album" : "Artist" }
                    Txt { width: parent.width; text: detail.item ? (detail.isAlbum ? detail.item.album : detail.item.name) : ""; lines: 2; font.pixelSize: 34; font.weight: Font.Medium; font.letterSpacing: -1.1 }
                    Txt {
                        width: parent.width; lines: 1; color: Theme.text2
                        text: !detail.item ? "" : (detail.isAlbum ? detail.item.artist + " · " : "") + detail.tracks.length + (detail.tracks.length === 1 ? " song" : " songs")
                              + (detail.isAlbum && detail.item.dur ? " · " + Math.max(1, Math.round(detail.item.dur / 60000)) + " min" : "")
                    }
                    Item { width: 1; height: Theme.s2 }
                    Row {
                        spacing: Theme.s2
                        MediaBtn { kind: "primary"; icon: "play"; text: "Play"; enabled: Media.available && detail.tracks.length > 0; onClicked: { Media.setShuffle(false); mu.playList(detail.tracks, 0); } }
                        MediaBtn { icon: "shuffle"; text: "Shuffle"; enabled: Media.available && detail.tracks.length > 0; onClicked: Media.playShuffled(mu.paths(detail.tracks)) }
                    }
                }
            }
            Column {
                width: parent.width
                Repeater {
                    model: detail.tracks
                    SongRow {
                        required property var modelData
                        required property int index
                        width: dcol.width
                        song: modelData
                        number: detail.isAlbum ? (modelData.track || index + 1) : 0
                        showArt: !detail.isAlbum
                        onClicked: mu.playList(detail.tracks, index)
                    }
                }
            }
        }
    }

    // in-app mini player (library and detail pages)
    MiniPlayer {
        visible: Media.active && mu.page.view !== "now"
        opensApp: false
        anchors.horizontalCenter: parent.horizontalCenter
        anchors.bottom: parent.bottom
        anchors.bottomMargin: Theme.s4
        width: Math.min(560, parent.width - 2 * Theme.s4)
        onTapped: mu.push("now")
    }

    // ═══════════════ now playing ═══════════════
    Rectangle {
        id: now
        anchors.fill: parent
        visible: mu.page.view === "now"
        color: Theme.bg
        readonly property bool land: mu.width > mu.height * 1.15 && mu.width >= 560
        readonly property var info: Media.nowInfo

        RowLayout {
            id: nowHead
            x: mu.pad; y: Theme.s4
            width: parent.width - 2 * mu.pad
            spacing: Theme.s2
            MediaBtn { kind: "ghost"; icon: "down"; onClicked: mu.back() }
            MonoLabel { Layout.fillWidth: true; text: Media.active ? (Media.playing ? "Now playing" : "Paused") + (Media.order.length > 1 ? " · " + (Media.at + 1) + " of " + Media.order.length : "") : "Nothing playing"; color: Media.playing ? Theme.accent : Theme.text3 }
            MediaBtn { icon: "queue"; text: mu.width >= 480 ? "Queue" : ""; small: true; active: mu.queueOpen; onClicked: mu.queueOpen = !mu.queueOpen }
        }

        Item {
            id: stage
            anchors.top: nowHead.bottom
            anchors.bottom: parent.bottom
            x: mu.pad
            width: parent.width - 2 * mu.pad
            readonly property real artSize: now.land ? Math.min(height - Theme.s6, width * (width >= 760 ? 0.42 : 0.34)) : Math.min(width * 0.86, height - 400)

            MediaArt {
                id: bigArt
                width: Math.max(120, stage.artSize)
                height: width
                x: now.land ? 0 : (stage.width - width) / 2
                y: now.land ? (stage.height - height) / 2 - Theme.s2 : Theme.s3
                radius: Theme.rLg
                decode: 800
                maskColor: Theme.bg
                source: now.info.art
            }
            Column {
                id: ctl
                x: now.land ? bigArt.width + (stage.width >= 700 ? Theme.s8 : Theme.s5) : 0
                width: now.land ? stage.width - x : stage.width
                y: now.land ? (stage.height - height) / 2 - Theme.s2 : bigArt.y + bigArt.height + Theme.s5
                spacing: Theme.s3
                MonoLabel { width: parent.width; text: now.info.album; horizontalAlignment: now.land ? Text.AlignLeft : Text.AlignHCenter }
                Txt { width: parent.width; text: now.info.title || "Nothing playing"; lines: 2; font.pixelSize: now.land ? 34 : 28; font.weight: Font.Medium; font.letterSpacing: -1; horizontalAlignment: now.land ? Text.AlignLeft : Text.AlignHCenter }
                Txt { width: parent.width; text: now.info.artist; lines: 1; color: Theme.text2; font.pixelSize: Theme.tMd; horizontalAlignment: now.land ? Text.AlignLeft : Text.AlignHCenter }
                Item { width: 1; height: Theme.s2 }
                LineSlider {
                    id: seek
                    width: parent.width
                    enabled: Media.active && Media.duration > 0
                    property bool holding: false
                    onMoved: function (v) { holding = true; hold.restart(); Media.seek(v * Media.duration); }
                    Binding on value { when: !seek.holding; value: Media.progress }
                    Timer { id: hold; interval: 350; onTriggered: seek.holding = false }
                }
                RowLayout {
                    width: parent.width
                    MonoLabel { text: M.dur(Media.position) }
                    Item { Layout.fillWidth: true }
                    MonoLabel { text: Media.duration > 0 ? "−" + M.dur(Media.duration - Media.position) : M.dur(0) }
                }
                Item { width: 1; height: Theme.s2 }
                Row {
                    anchors.horizontalCenter: now.land ? undefined : parent.horizontalCenter
                    spacing: ctl.width >= 380 ? Theme.s3 : Theme.s1
                    MediaBtn { icon: "shuffle"; kind: "ghost"; active: Media.shuffle; anchors.verticalCenter: parent.verticalCenter; onClicked: Media.setShuffle(!Media.shuffle) }
                    MediaBtn { icon: "prev"; anchors.verticalCenter: parent.verticalCenter; enabled: Media.active; onClicked: Media.prev() }
                    MediaBtn { icon: Media.playing ? "pause" : "play"; kind: "primary"; big: true; implicitWidth: 96; enabled: Media.active; anchors.verticalCenter: parent.verticalCenter; onClicked: Media.toggle() }
                    MediaBtn { icon: "next"; anchors.verticalCenter: parent.verticalCenter; enabled: Media.active; onClicked: Media.next(false) }
                    MediaBtn { icon: Media.repeat === "one" ? "repeat1" : "repeat"; kind: "ghost"; active: Media.repeat !== "off"; anchors.verticalCenter: parent.verticalCenter; onClicked: Media.cycleRepeat() }
                }
                MonoLabel {
                    width: parent.width
                    horizontalAlignment: now.land ? Text.AlignLeft : Text.AlignHCenter
                    text: (Media.shuffle ? "Shuffle on" : "In order") + " · " + (Media.repeat === "off" ? "Repeat off" : Media.repeat === "all" ? "Repeat all" : "Repeat one")
                }
            }
        }
    }

    // queue: a side sheet over the now-playing screen
    Sheet {
        visible: mu.queueOpen
        side: mu.width >= 640
        title: "Up next"
        onClosed: mu.queueOpen = false
        Txt { visible: !Media.upNext.length; text: Media.active ? "Nothing after this song." : "Nothing in the queue."; color: Theme.text3 }
        Card {
            visible: Media.active
            width: parent.width
            height: qcol.implicitHeight
            Column {
                id: qcol
                width: parent.width
                Row1 {
                    tappable: false
                    last: !Media.upNext.length
                    MediaArt { Layout.preferredWidth: 40; Layout.preferredHeight: 40; source: Media.nowInfo.art; decode: 100; maskColor: Theme.surface }
                    Column {
                        Layout.fillWidth: true
                        Txt { width: parent.width; text: Media.nowInfo.title; lines: 1; font.weight: Font.Medium; color: Theme.accent }
                        Txt { width: parent.width; text: Media.nowInfo.artist; lines: 1; color: Theme.text2; font.pixelSize: Theme.tSm }
                    }
                    Dot { tone: "accent"; pulse: Media.playing }
                }
                Repeater {
                    model: Media.upNext
                    Row1 {
                        required property string modelData
                        required property int index
                        readonly property var i: Media.info(modelData)
                        last: index === Media.upNext.length - 1
                        MonoLabel { text: (index + 1 < 10 ? "0" : "") + (index + 1); Layout.preferredWidth: 22 }
                        Column {
                            Layout.fillWidth: true
                            Txt { width: parent.width; text: i.title; lines: 1 }
                            Txt { width: parent.width; text: i.artist; lines: 1; color: Theme.text2; font.pixelSize: Theme.tSm }
                        }
                        MediaBtn { kind: "ghost"; small: true; icon: "x"; iconSize: 15; onClicked: Media.removeAt(Media.at + 1 + index) }
                        onClicked: Media.jump(Media.at + 1 + index)
                    }
                }
            }
        }
    }

    // ─── a song row (songs tab, album and artist pages) ───
    component SongRow: Row1 {
        id: sr
        property var song: ({})
        property int number: 0
        property bool showArt: true
        readonly property bool isCurrent: Media.current === song.path
        minH: 60
        padH: 4
        MonoLabel { visible: sr.number > 0; text: (sr.number < 10 ? "0" : "") + sr.number; Layout.preferredWidth: 24; color: sr.isCurrent ? Theme.accent : Theme.text3 }
        MediaArt { visible: sr.showArt && sr.number === 0; Layout.preferredWidth: 44; Layout.preferredHeight: 44; source: sr.song.art || ""; decode: 100; maskColor: Theme.bg }
        Column {
            Layout.fillWidth: true
            spacing: 2
            Txt { width: parent.width; text: sr.song.title || ""; lines: 1; font.weight: Font.Medium; color: sr.isCurrent ? Theme.accent : Theme.text }
            Txt { width: parent.width; text: (sr.song.artist || "") + (sr.number > 0 ? "" : " · " + (sr.song.album || "")); lines: 1; color: Theme.text2; font.pixelSize: Theme.tSm }
        }
        Dot { visible: sr.isCurrent; tone: "accent"; pulse: Media.playing }
        MonoLabel { text: sr.song.dur ? M.dur(sr.song.dur) : ""; Layout.preferredWidth: 44; horizontalAlignment: Text.AlignRight }
    }
}
