import QtQuick
import QtQuick.Layouts
import QtQuick.Controls.Basic
import Orbit
import "../js/glyphs.js" as G
import "../js/time.js" as T

// Files: the tablet's home folder and USB drives. Locations, a breadcrumb path, grid and list
// views, sort, search in the folder, multi-select with copy / move / rename / delete, new folder,
// and storage use. Files open in their app via Sys.openFile.
Item {
    id: fa

    // ─── glyphs used here (js/glyphs.js, falls back to js/icons.js) ───
    component Gl: Icon { property string g: "dot"; source: G.url(g, color, stroke) }
    /** A capsule button that takes a glyph name: ghost by default, violet-soft when `active`. */
    component GBtn: Rectangle {
        id: gb
        property string g: ""
        property string text: ""
        property bool active: false
        property color tint: active ? Theme.accent : Theme.text2
        signal clicked()
        implicitHeight: 44
        implicitWidth: text !== "" ? gbRow.implicitWidth + 30 : 44
        radius: height / 2
        color: active ? Theme.strongSoft : "transparent"
        opacity: enabled ? 1 : 0.4
        Row {
            id: gbRow
            anchors.centerIn: parent
            spacing: 7
            Gl { g: gb.g; size: 18; color: gb.tint; anchors.verticalCenter: parent.verticalCenter }
            Txt { visible: gb.text !== ""; text: gb.text; color: gb.tint === Theme.text2 ? Theme.text : gb.tint; font.pixelSize: Theme.tSm + 1; font.weight: Font.Medium; anchors.verticalCenter: parent.verticalCenter }
        }
        Press { onClicked: gb.clicked() }
    }

    // ─── state ───
    readonly property string home: Files.home
    readonly property bool wide: width >= 720
    readonly property bool narrow: width < 560
    property string path: home
    property var entries: []
    property string query: ""
    property bool searching: false
    property string sortKey: Native.load("files-sort") || "name"
    property bool sortAsc: Native.load("files-order") !== "desc"
    property string view: Native.load("files-view") || "grid"
    property bool selecting: false
    property var selected: ({})
    readonly property int selCount: Object.keys(selected).length
    property var clip: null            // { mode: "copy" | "move", paths: [] }
    property var drives: []
    property var usage: ({ total: 0, free: 0 })
    property bool sortOpen: false
    readonly property bool canShare: !!Sys.appById("drop")

    readonly property var places: [
        { name: "Home", path: home, glyph: "home" },
        { name: "Downloads", path: home + "/Downloads", glyph: "download" },
        { name: "Documents", path: home + "/Documents", glyph: "doc" },
        { name: "Pictures", path: home + "/Pictures", glyph: "image" },
        { name: "Music", path: home + "/Music", glyph: "music" },
        { name: "Videos", path: home + "/Videos", glyph: "video" }
    ]
    readonly property var locations: places.concat(drives)
    /** The location the current folder belongs to (longest matching root, Home last). */
    readonly property var location: {
        var best = places[0];
        for (var i = 1; i < locations.length; i++) {
            var p = locations[i].path;
            if ((path === p || path.indexOf(p + "/") === 0) && p.length > best.path.length) best = locations[i];
        }
        return best;
    }
    readonly property var root: location.drive ? location : places[0]
    readonly property var crumbs: {
        var out = [{ name: root.name, path: root.path }];
        if (path === root.path || path.indexOf(root.path + "/") !== 0) return out;
        var acc = root.path;
        path.slice(root.path.length + 1).split("/").forEach(function (seg) { acc += "/" + seg; out.push({ name: seg, path: acc }); });
        return out;
    }
    readonly property string folderName: crumbs[crumbs.length - 1].name

    readonly property var shown: {
        var q = query.trim().toLowerCase();
        var list = entries.filter(function (e) { return !q || e.name.toLowerCase().indexOf(q) >= 0; });
        var k = sortKey, dir = sortAsc ? 1 : -1;
        list.sort(function (a, b) {
            if (a.dir !== b.dir) return a.dir ? -1 : 1;
            var r = 0;
            if (k === "date") r = a.modified - b.modified;
            else if (k === "size") r = a.size - b.size;
            else if (k === "kind") r = a.kind.localeCompare(b.kind);
            if (r === 0) r = a.name.toLowerCase().localeCompare(b.name.toLowerCase());
            return r * dir;
        });
        return list;
    }

    // ─── helpers ───
    function fmtSize(b) {
        if (b < 1024) return b + " B";
        var u = ["KB", "MB", "GB", "TB"], i = -1;
        do { b /= 1024; i++; } while (b >= 1024 && i < u.length - 1);
        return (b >= 100 ? Math.round(b) : b.toFixed(1)) + " " + u[i];
    }
    function ext(name) { var i = name.lastIndexOf("."); return i > 0 ? name.slice(i + 1).toUpperCase().slice(0, 4) : ""; }
    function meta(e) {
        var d = T.relative(e.modified, Store.now);
        return e.dir ? "Folder · " + d : fmtSize(e.size) + " · " + d;
    }
    function reload() {
        entries = Files.list(path);
        usage = Files.usage(path);
        var s = {};
        for (var p in selected) if (entries.some(function (e) { return e.path === p; })) s[p] = true;
        selected = s;
    }
    function scanDrives() {
        var out = [], user = home.split("/").pop();
        Files.list("/media").forEach(function (e) {
            if (!e.dir) return;
            if (e.name === user || e.name === "root") Files.list(e.path).forEach(function (k) { if (k.dir && Files.mounted(k.path)) out.push({ name: k.name, path: k.path, glyph: "usb", drive: true }); });
            else if (Files.mounted(e.path)) out.push({ name: e.name, path: e.path, glyph: "usb", drive: true });
        });
        if (JSON.stringify(out) !== JSON.stringify(drives)) drives = out;
        if (path.indexOf("/media") === 0 && !Files.list(path).length && !out.some(function (d) { return path.indexOf(d.path) === 0; })) cd(home);
    }
    function cd(p) {
        if (!Files.allowed(p)) return;
        path = p;
        query = "";
        searching = false;
        selected = ({});
        selecting = false;
        reload();
        grid.positionViewAtBeginning();
        list.positionViewAtBeginning();
    }
    function up() {
        if (path === root.path) return false;
        cd(path.slice(0, path.lastIndexOf("/")) || root.path);
        return true;
    }
    function activate(e) {
        if (selecting) { toggle(e); return; }
        if (e.dir) cd(e.path);
        else Sys.openFile(e.path, e.kind);
    }
    function toggle(e) {
        var s = Object.assign({}, selected);
        if (s[e.path]) delete s[e.path]; else s[e.path] = true;
        selected = s;
        if (!Object.keys(s).length) selecting = false;
    }
    function startSelect(e) { selecting = true; var s = {}; if (e) s[e.path] = true; selected = s; }
    function selectAll() { var s = {}; shown.forEach(function (e) { s[e.path] = true; }); selected = s; }
    function endSelect() { selecting = false; selected = ({}); }
    function selPaths() { return Object.keys(selected); }
    function baseName(p) { return p.slice(p.lastIndexOf("/") + 1); }
    function setSort(k) {
        if (sortKey === k) sortAsc = !sortAsc; else { sortKey = k; sortAsc = k === "name" || k === "kind"; }
        Native.save("files-sort", sortKey);
        Native.save("files-order", sortAsc ? "asc" : "desc");
    }
    function setView(v) { view = v; Native.save("files-view", v); }

    function stage(mode) { clip = { mode: mode, paths: selPaths() }; endSelect(); }
    function paste() {
        if (!clip) return;
        var errs = [], n = 0;
        clip.paths.forEach(function (p) {
            var err = clip.mode === "move" ? Files.move(p, fa.path) : Files.copy(p, fa.path);
            if (err) errs.push(err); else n++;
        });
        var verb = clip.mode === "move" ? "Moved" : "Copied";
        clip = null;
        reload();
        if (errs.length) Store.toast("urgent", errs[0] + (errs.length > 1 ? " (" + errs.length + " items)" : ""));
        if (n) Store.toast("success", verb + " " + n + (n === 1 ? " item" : " items") + " to " + folderName);
    }
    function removeSelected() {
        var errs = [], n = 0;
        selPaths().forEach(function (p) { var e = Files.remove(p); if (e) errs.push(e); else n++; });
        endSelect();
        reload();
        if (errs.length) Store.toast("urgent", errs[0]);
        else Store.toast("success", n === 1 ? "Deleted 1 item" : "Deleted " + n + " items");
    }
    function share() {
        Sys.setArgs("drop", { paths: selPaths() });
        endSelect();
        Sys.open("drop");
    }

    /** Back: close a sheet or popover, leave select / search, then go up a folder. */
    function back() {
        if (sheet.mode !== "") { sheet.mode = ""; return true; }
        if (sortOpen) { sortOpen = false; return true; }
        if (selecting) { endSelect(); return true; }
        if (searching || query) { query = ""; searching = false; return true; }
        return up();
    }

    function readArgs() {
        var a = Sys.appArgs.files;
        if (!a) return;
        Sys.setArgs("files", null);
        if (a.path) cd(a.path);
    }
    Component.onCompleted: {
        ["Downloads", "Documents", "Pictures", "Music", "Videos"].forEach(function (n) {
            if (!Files.list(fa.home).some(function (e) { return e.name === n; })) Files.mkdir(fa.home, n);
        });
        scanDrives();
        reload();
        readArgs();
    }
    Connections { target: Sys; function onAppArgsChanged() { fa.readArgs(); } }
    onVisibleChanged: if (visible) { scanDrives(); reload(); }
    Timer { interval: 4000; running: fa.visible; repeat: true; onTriggered: fa.scanDrives() }

    // ─── storage: a monoline track with the used part in violet and a blue dot where it ends ───
    component UsageLine: Column {
        id: ul
        property real total: 0
        property real free: 0
        readonly property real used: Math.max(0, total - free)
        readonly property real frac: total > 0 ? Math.min(1, used / total) : 0
        spacing: 8
        Item {
            width: ul.width
            height: 12
            Rectangle { anchors.verticalCenter: parent.verticalCenter; width: parent.width; height: 4; radius: 2; color: Theme.surface3 }
            Rectangle { anchors.verticalCenter: parent.verticalCenter; width: Math.max(4, (parent.width - 10) * ul.frac + 4); height: 4; radius: 2; color: Theme.strong }
            Rectangle { x: (parent.width - 10) * ul.frac - 1; anchors.verticalCenter: parent.verticalCenter; width: 10; height: 10; radius: 5; color: Theme.accent }
        }
        RowLayout {
            width: ul.width
            MonoLabel { text: ul.total > 0 ? fa.fmtSize(ul.free) + " free" : "—"; color: Theme.text2 }
            Item { Layout.fillWidth: true }
            MonoLabel { text: ul.total > 0 ? "of " + fa.fmtSize(ul.total) : "" }
        }
    }

    // ─────────────── side: locations + storage (wide) ───────────────
    Rectangle {
        id: side
        visible: fa.wide
        width: fa.wide ? 232 : 0
        height: parent.height
        color: Theme.bg2
        Rectangle { anchors.right: parent.right; width: 1; height: parent.height; color: Theme.line }
        Flickable {
            anchors.fill: parent
            anchors.bottomMargin: storeBox.height + Theme.s4
            contentHeight: sideCol.implicitHeight + Theme.s6
            clip: true
            boundsBehavior: Flickable.StopAtBounds
            Column {
                id: sideCol
                x: Theme.s3
                y: Theme.s5
                width: side.width - 2 * Theme.s3
                spacing: 2
                Txt { x: Theme.s3; text: "Files"; font.pixelSize: 28; font.weight: Font.Medium; font.letterSpacing: -0.8; bottomPadding: Theme.s4 }
                MonoLabel { x: Theme.s3; text: "Locations"; bottomPadding: 6 }
                Repeater { model: fa.places; delegate: placeRow }
                MonoLabel { x: Theme.s3; visible: fa.drives.length > 0; text: "USB drives"; topPadding: Theme.s4; bottomPadding: 6 }
                Repeater { model: fa.drives; delegate: placeRow }
            }
        }
        Column {
            id: storeBox
            x: Theme.s5
            width: side.width - 2 * Theme.s5
            anchors.bottom: parent.bottom
            anchors.bottomMargin: Theme.s5
            spacing: 10
            MonoLabel { text: fa.location.drive ? fa.location.name : "This tablet" }
            UsageLine { width: parent.width; total: fa.usage.total; free: fa.usage.free }
        }
    }
    Component {
        id: placeRow
        Rectangle {
            required property var modelData
            readonly property bool on: fa.location.path === modelData.path
            width: sideCol.width
            height: 46
            radius: 23
            color: on ? Theme.surface : "transparent"
            border.width: on ? 1 : 0
            border.color: Theme.line
            Row {
                x: 14
                anchors.verticalCenter: parent.verticalCenter
                spacing: 12
                Gl { g: modelData.glyph; size: 18; color: parent.parent.on ? Theme.accent : Theme.text2; anchors.verticalCenter: parent.verticalCenter }
                Txt { text: modelData.name; font.pixelSize: Theme.tSm + 1; font.weight: parent.parent.on ? Font.Medium : Font.Normal; anchors.verticalCenter: parent.verticalCenter; width: sideCol.width - 60; lines: 1 }
            }
            Press { onClicked: fa.cd(modelData.path) }
        }
    }

    // ─────────────── main ───────────────
    Item {
        id: main
        x: side.width
        width: parent.width - side.width
        height: parent.height
        readonly property int pad: fa.narrow ? Theme.s4 : Theme.s6

        // narrow: locations as capsules
        ListView {
            id: placeChips
            visible: !fa.wide
            x: 0
            y: visible ? Theme.s4 : 0
            width: parent.width
            height: visible ? 40 : 0
            orientation: ListView.Horizontal
            spacing: Theme.s2
            leftMargin: main.pad
            rightMargin: main.pad
            clip: true
            boundsBehavior: Flickable.StopAtBounds
            model: fa.locations
            delegate: Chip {
                required property var modelData
                text: modelData.name
                checked: fa.location.path === modelData.path
                onClicked: fa.cd(modelData.path)
            }
        }

        // header: breadcrumb or search + actions
        Item {
            id: head
            x: main.pad
            y: placeChips.y + placeChips.height + (fa.wide ? Theme.s5 : Theme.s3)
            width: main.width - 2 * main.pad
            height: 44

            RowLayout {
                id: actions
                anchors.right: parent.right
                anchors.top: parent.top
                height: 44
                spacing: 2
                Btn { kind: "ghost"; icon: "search"; visible: !fa.selecting; onClicked: { fa.searching = !fa.searching; if (fa.searching) Qt.callLater(function () { search.forceActiveFocus(); }); else fa.query = ""; } }
                GBtn { visible: !fa.selecting; g: "sort"; active: fa.sortOpen; onClicked: fa.sortOpen = !fa.sortOpen }
                GBtn { visible: !fa.selecting && !fa.narrow; g: fa.view === "grid" ? "list" : "grid"; onClicked: fa.setView(fa.view === "grid" ? "list" : "grid") }
                GBtn { visible: !fa.selecting && !fa.narrow; g: "folderplus"; onClicked: sheet.open("mkdir") }
                Btn { visible: !fa.selecting && fa.shown.length > 0; small: true; text: "Select"; onClicked: fa.startSelect(null) }
                Btn { visible: fa.selecting; small: true; kind: "ghost"; text: fa.selCount === fa.shown.length ? "Select none" : "Select all"
                      onClicked: fa.selCount === fa.shown.length ? (fa.selected = ({})) : fa.selectAll() }
                Btn { visible: fa.selecting; small: true; text: "Done"; onClicked: fa.endSelect() }
            }

            // breadcrumb / search share one capsule
            Rectangle {
                id: crumbBar
                x: 0
                y: 0
                width: head.width - actions.width - Theme.s2
                height: 44
                radius: 22
                color: Theme.surface
                border.width: 1
                border.color: search.activeFocus ? Theme.accent : Theme.line2

                ListView {
                    id: crumbList
                    visible: !fa.searching
                    anchors.fill: parent
                    anchors.leftMargin: 6
                    anchors.rightMargin: 6
                    orientation: ListView.Horizontal
                    clip: true
                    boundsBehavior: Flickable.StopAtBounds
                    model: fa.crumbs
                    onCountChanged: Qt.callLater(function () { crumbList.positionViewAtEnd(); })
                    onWidthChanged: Qt.callLater(function () { crumbList.positionViewAtEnd(); })
                    delegate: Item {
                        required property var modelData
                        required property int index
                        readonly property bool last: index === fa.crumbs.length - 1
                        width: crumbTxt.implicitWidth + 24 + (index > 0 ? 18 : 0)
                        height: 44
                        Gl { visible: index > 0; g: "right"; size: 14; stroke: 2.2; color: Theme.text3; anchors.verticalCenter: parent.verticalCenter; x: 0 }
                        Rectangle {
                            x: index > 0 ? 18 : 0
                            anchors.verticalCenter: parent.verticalCenter
                            width: crumbTxt.implicitWidth + 24
                            height: 32
                            radius: 16
                            color: parent.last ? Theme.strongSoft : "transparent"
                            Txt {
                                id: crumbTxt
                                anchors.centerIn: parent
                                text: modelData.name
                                font.pixelSize: Theme.tSm + 1
                                font.weight: parent.parent.last ? Font.Medium : Font.Normal
                                color: parent.parent.last ? Theme.text : Theme.text2
                            }
                            MouseArea { anchors.fill: parent; anchors.margins: -6; onClicked: fa.cd(modelData.path) }
                        }
                    }
                }
                RowLayout {
                    visible: fa.searching
                    anchors.fill: parent
                    anchors.leftMargin: 16
                    anchors.rightMargin: 4
                    spacing: 8
                    Icon { name: "search"; size: 17; color: Theme.text3 }
                    Input {
                        id: search
                        Layout.fillWidth: true
                        implicitHeight: 42
                        background: null
                        leftPadding: 0
                        placeholderText: "Search in " + fa.folderName
                        text: fa.query
                        onTextChanged: fa.query = text
                        inputMethodHints: Qt.ImhNoPredictiveText
                    }
                    Btn { kind: "ghost"; small: true; icon: "x"; onClicked: { fa.query = ""; fa.searching = false; } }
                }
            }
        }

        // the listing
        Item {
            id: body
            x: main.pad
            anchors.top: head.bottom
            anchors.topMargin: Theme.s4
            anchors.bottom: footer.top
            width: main.width - 2 * main.pad

            GridView {
                id: grid
                visible: fa.view === "grid"
                anchors.fill: parent
                anchors.leftMargin: -6
                anchors.rightMargin: -6
                clip: true
                readonly property int cols: Math.max(2, Math.floor(width / 128))
                cellWidth: Math.floor(width / cols)
                cellHeight: cellWidth + 34
                model: fa.shown
                boundsBehavior: Flickable.StopAtBounds
                bottomMargin: 96
                ScrollIndicator.vertical: ScrollIndicator { }
                delegate: Item {
                    id: tile
                    required property var modelData
                    readonly property bool sel: !!fa.selected[modelData.path]
                    width: grid.cellWidth
                    height: grid.cellHeight
                    Rectangle {
                        id: tileBox
                        x: 6; y: 6
                        width: parent.width - 12
                        height: width
                        radius: Theme.rLg
                        color: tile.sel ? Theme.accentSoft : Theme.surface
                        border.width: tile.sel ? 2 : 1
                        border.color: tile.sel ? Theme.accent : Theme.line
                        Image {
                            visible: modelData.kind === "image"
                            anchors.fill: parent
                            anchors.margins: 8
                            source: visible ? Files.url(modelData.path) : ""
                            sourceSize.width: 240
                            sourceSize.height: 240
                            fillMode: Image.PreserveAspectCrop
                            asynchronous: true
                            clip: true
                        }
                        Column {
                            visible: modelData.kind !== "image"
                            anchors.centerIn: parent
                            spacing: 6
                            Gl {
                                anchors.horizontalCenter: parent.horizontalCenter
                                g: G.forKind(modelData.kind)
                                size: Math.round(tileBox.width * 0.32)
                                stroke: 1.8
                                color: modelData.dir ? Theme.strong : Theme.text2
                            }
                            MonoLabel { visible: !modelData.dir && text !== ""; anchors.horizontalCenter: parent.horizontalCenter; text: fa.ext(modelData.name) }
                        }
                        // selection mark: a ring that fills with the blue dot
                        Rectangle {
                            visible: fa.selecting
                            x: parent.width - 30; y: 8
                            width: 22; height: 22; radius: 11
                            color: tile.sel ? Theme.accent : Theme.surface
                            border.width: tile.sel ? 0 : 1.5
                            border.color: Theme.line2
                            Icon { visible: tile.sel; anchors.centerIn: parent; name: "check"; size: 14; stroke: 2.6; color: Theme.accentInk }
                        }
                    }
                    Txt {
                        anchors.top: tileBox.bottom
                        anchors.topMargin: 6
                        x: 6
                        width: parent.width - 12
                        horizontalAlignment: Text.AlignHCenter
                        text: modelData.name
                        lines: 2
                        wrapMode: Text.WrapAnywhere
                        font.pixelSize: Theme.tSm
                        color: tile.sel ? Theme.accent : Theme.text
                    }
                    MouseArea {
                        anchors.fill: parent
                        onPressedChanged: tileBox.scale = pressed ? 0.96 : 1
                        onClicked: fa.activate(modelData)
                        onPressAndHold: if (!fa.selecting) fa.startSelect(modelData)
                    }
                    Behavior on opacity { NumberAnimation { duration: Theme.fast } }
                    opacity: fa.clip && fa.clip.mode === "move" && fa.clip.paths.indexOf(modelData.path) >= 0 ? 0.45 : 1
                }
            }

            ListView {
                id: list
                visible: fa.view === "list"
                anchors.fill: parent
                clip: true
                model: fa.shown
                boundsBehavior: Flickable.StopAtBounds
                bottomMargin: 96
                ScrollIndicator.vertical: ScrollIndicator { }
                delegate: Item {
                    id: row
                    required property var modelData
                    required property int index
                    readonly property bool sel: !!fa.selected[modelData.path]
                    width: list.width
                    height: 64
                    opacity: fa.clip && fa.clip.mode === "move" && fa.clip.paths.indexOf(modelData.path) >= 0 ? 0.45 : 1
                    Rectangle { anchors.fill: parent; anchors.topMargin: 2; anchors.bottomMargin: 2; radius: Theme.r; color: row.sel ? Theme.accentSoft : "transparent" }
                    RowLayout {
                        id: rowBox
                        anchors.fill: parent
                        anchors.leftMargin: 8
                        anchors.rightMargin: 8
                        spacing: Theme.s3
                        Check { visible: fa.selecting; on: row.sel; onClicked: fa.toggle(row.modelData) }
                        Rectangle {
                            Layout.preferredWidth: 44
                            Layout.preferredHeight: 44
                            radius: 14
                            color: Theme.surface
                            border.width: 1
                            border.color: Theme.line
                            Image {
                                visible: row.modelData.kind === "image"
                                anchors.fill: parent
                                anchors.margins: 5
                                source: visible ? Files.url(row.modelData.path) : ""
                                sourceSize.width: 96
                                sourceSize.height: 96
                                fillMode: Image.PreserveAspectCrop
                                asynchronous: true
                                clip: true
                            }
                            Gl { visible: row.modelData.kind !== "image"; anchors.centerIn: parent; g: G.forKind(row.modelData.kind); size: 20; color: row.modelData.dir ? Theme.strong : Theme.text2 }
                        }
                        Column {
                            Layout.fillWidth: true
                            spacing: 2
                            Txt { width: parent.width; text: row.modelData.name; lines: 1; font.weight: Font.Medium; color: row.sel ? Theme.accent : Theme.text }
                            Txt { width: parent.width; text: fa.meta(row.modelData); lines: 1; color: Theme.text3; font.pixelSize: Theme.tXs }
                        }
                        MonoLabel { visible: !fa.narrow && !row.modelData.dir; text: fa.ext(row.modelData.name) }
                        Gl { visible: row.modelData.dir && !fa.selecting; g: "right"; size: 16; color: Theme.text3 }
                    }
                    Rectangle { visible: row.index < fa.shown.length - 1; anchors.bottom: parent.bottom; x: 64; width: parent.width - 72; height: 1; color: Theme.line }
                    MouseArea {
                        anchors.fill: parent
                        z: -1
                        onPressedChanged: rowBox.opacity = pressed ? 0.7 : 1
                        onClicked: fa.activate(row.modelData)
                        onPressAndHold: if (!fa.selecting) fa.startSelect(row.modelData)
                    }
                }
            }

            Column {
                visible: fa.shown.length === 0
                anchors.centerIn: parent
                anchors.verticalCenterOffset: -30
                width: Math.min(parent.width, 360)
                spacing: Theme.s3
                Gl { anchors.horizontalCenter: parent.horizontalCenter; g: fa.query ? "search" : "folder"; size: 30; color: Theme.text3; opacity: 0.7 }
                Txt { width: parent.width; horizontalAlignment: Text.AlignHCenter; color: Theme.text3; font.pixelSize: Theme.tSm
                      text: fa.query ? "Nothing here matches “" + fa.query.trim() + "”." : "This folder is empty." }
            }
        }

        // narrow: storage as a footer line
        Item {
            id: footer
            visible: !fa.wide
            anchors.bottom: parent.bottom
            x: main.pad
            width: main.width - 2 * main.pad
            height: visible ? 52 : 0
            Rectangle { width: parent.width; height: 1; color: Theme.line }
            UsageLine { y: 12; width: parent.width; total: fa.usage.total; free: fa.usage.free }
        }

        // the floating bar: selection actions, or a staged copy / move waiting for "Paste here"
        Rectangle {
            id: bar
            readonly property bool show: fa.selecting || !!fa.clip
            anchors.horizontalCenter: parent.horizontalCenter
            y: show ? parent.height - footer.height - height - Theme.s4 : parent.height + 10
            Behavior on y { NumberAnimation { duration: Theme.med; easing.type: Easing.OutBack; easing.overshoot: 1.2 } }
            width: Math.min(main.width - 2 * Theme.s4, barRow.implicitWidth + 2 * Theme.s3)
            height: 60
            radius: 30
            color: Theme.surface
            border.width: 1
            border.color: Theme.line2
            RowLayout {
                id: barRow
                anchors.fill: parent
                anchors.leftMargin: Theme.s4
                anchors.rightMargin: Theme.s2
                spacing: fa.narrow ? 0 : Theme.s1
                // selection
                MonoLabel { visible: fa.selecting; text: fa.selCount + " selected"; color: Theme.text2; Layout.rightMargin: Theme.s2 }
                GBtn { visible: fa.selecting; g: "copy"; text: fa.narrow ? "" : "Copy"; enabled: fa.selCount > 0; onClicked: fa.stage("copy") }
                GBtn { visible: fa.selecting; g: "move"; text: fa.narrow ? "" : "Move"; enabled: fa.selCount > 0; onClicked: fa.stage("move") }
                GBtn { visible: fa.selecting; g: "edit"; text: fa.narrow ? "" : "Rename"; enabled: fa.selCount === 1; onClicked: sheet.open("rename") }
                GBtn { visible: fa.selecting && fa.canShare; g: "share"; text: fa.narrow ? "" : "Share"; enabled: fa.selCount > 0; onClicked: fa.share() }
                GBtn { visible: fa.selecting; g: "trash"; tint: Theme.urgent; text: fa.narrow ? "" : "Delete"; enabled: fa.selCount > 0; onClicked: sheet.open("delete") }
                // staged copy / move
                Gl { visible: !fa.selecting && !!fa.clip; g: fa.clip && fa.clip.mode === "move" ? "move" : "copy"; size: 18; color: Theme.accent }
                Txt {
                    visible: !fa.selecting && !!fa.clip
                    Layout.maximumWidth: fa.narrow ? 150 : 300
                    lines: 1
                    text: fa.clip ? (fa.clip.mode === "move" ? "Move " : "Copy ") + (fa.clip.paths.length === 1 ? "“" + fa.baseName(fa.clip.paths[0]) + "”" : fa.clip.paths.length + " items") : ""
                    font.pixelSize: Theme.tSm + 1
                    Layout.leftMargin: 6
                    Layout.rightMargin: Theme.s2
                }
                Btn { visible: !fa.selecting && !!fa.clip; small: true; kind: "primary"; text: fa.narrow ? "Paste" : "Paste in " + fa.folderName; onClicked: fa.paste() }
                Btn { visible: !fa.selecting && !!fa.clip; kind: "ghost"; icon: "x"; onClicked: fa.clip = null }
            }
        }
    }

    // ─────────────── sort popover ───────────────
    Item {
        anchors.fill: parent
        visible: fa.sortOpen
        z: 40
        MouseArea { anchors.fill: parent; onClicked: fa.sortOpen = false }
        Card {
            id: sortCard
            x: Math.max(Theme.s4, parent.width - width - main.pad)
            y: head.y + head.height + 6
            width: 240
            height: sortCol.implicitHeight + Theme.s3 * 2
            MouseArea { anchors.fill: parent }
            Column {
                id: sortCol
                x: Theme.s2
                y: Theme.s3
                width: parent.width - 2 * Theme.s2
                spacing: 2
                MonoLabel { x: 12; text: "Sort by"; bottomPadding: 6 }
                Repeater {
                    model: [["name", "Name"], ["date", "Date modified"], ["size", "Size"], ["kind", "Kind"]]
                    Rectangle {
                        required property var modelData
                        readonly property bool on: fa.sortKey === modelData[0]
                        width: sortCol.width
                        height: 44
                        radius: 22
                        color: on ? Theme.strongSoft : "transparent"
                        Txt { x: 14; anchors.verticalCenter: parent.verticalCenter; text: modelData[1]; font.pixelSize: Theme.tSm + 1; font.weight: parent.on ? Font.Medium : Font.Normal }
                        Gl { visible: parent.on; anchors.right: parent.right; anchors.rightMargin: 14; anchors.verticalCenter: parent.verticalCenter; g: fa.sortAsc ? "up" : "down"; size: 16; stroke: 2.2; color: Theme.accent }
                        MouseArea { anchors.fill: parent; onClicked: fa.setSort(modelData[0]) }
                    }
                }
                // narrow panes keep view and new folder here instead of the toolbar
                Rectangle { visible: fa.narrow; x: 12; width: parent.width - 24; height: 1; color: Theme.line }
                MonoLabel { visible: fa.narrow; x: 12; text: "View"; topPadding: 10; bottomPadding: 6 }
                Row {
                    visible: fa.narrow
                    x: 6
                    spacing: Theme.s2
                    Chip { text: "Grid"; checked: fa.view === "grid"; onClicked: fa.setView("grid") }
                    Chip { text: "List"; checked: fa.view === "list"; onClicked: fa.setView("list") }
                }
                Item { visible: fa.narrow; width: 1; height: 6 }
                Rectangle {
                    visible: fa.narrow
                    width: sortCol.width
                    height: 44
                    radius: 22
                    color: "transparent"
                    Row {
                        x: 14; anchors.verticalCenter: parent.verticalCenter; spacing: 10
                        Gl { g: "folderplus"; size: 17; color: Theme.text2; anchors.verticalCenter: parent.verticalCenter }
                        Txt { text: "New folder"; font.pixelSize: Theme.tSm + 1; anchors.verticalCenter: parent.verticalCenter }
                    }
                    MouseArea { anchors.fill: parent; onClicked: { fa.sortOpen = false; sheet.open("mkdir"); } }
                }
            }
        }
    }

    // ─────────────── sheets: new folder, rename, delete ───────────────
    Sheet {
        id: sheet
        property string mode: ""
        property string err: ""
        visible: mode !== ""
        title: mode === "mkdir" ? "New folder in " + fa.folderName : mode === "rename" ? "Rename" : fa.selCount === 1 ? "Delete “" + fa.baseName(fa.selPaths()[0] || "") + "”?" : "Delete " + fa.selCount + " items?"
        onClosed: mode = ""
        function open(m) {
            err = "";
            mode = m;
            if (m === "mkdir") nameIn.text = "";
            if (m === "rename") nameIn.text = fa.baseName(fa.selPaths()[0] || "");
            if (m !== "delete") Qt.callLater(function () {
                nameIn.forceActiveFocus();
                var dot = nameIn.text.lastIndexOf(".");
                nameIn.select(0, dot > 0 && m === "rename" ? dot : nameIn.text.length);
            });
        }
        function submit() {
            var name = nameIn.text.trim();
            if (!name) return;
            var e = mode === "mkdir" ? Files.mkdir(fa.path, name) : Files.rename(fa.selPaths()[0], name);
            if (e) { err = e; return; }
            if (mode === "rename") fa.endSelect();
            mode = "";
            fa.reload();
        }

        Input {
            id: nameIn
            visible: sheet.mode === "mkdir" || sheet.mode === "rename"
            width: parent.width
            placeholderText: sheet.mode === "mkdir" ? "Folder name" : "New name"
            onAccepted: sheet.submit()
            onTextChanged: sheet.err = ""
        }
        Txt { visible: sheet.err !== ""; text: sheet.err; color: Theme.urgent; font.pixelSize: Theme.tSm }
        Txt {
            visible: sheet.mode === "delete"
            width: parent.width
            text: "Deleted files do not go to a bin. This cannot be undone."
            color: Theme.text2
        }
        RowLayout {
            width: parent.width
            spacing: Theme.s2
            Item { Layout.fillWidth: true }
            Btn { kind: "ghost"; text: "Cancel"; onClicked: sheet.mode = "" }
            Btn {
                visible: sheet.mode !== "delete"
                kind: "primary"
                text: sheet.mode === "mkdir" ? "Create folder" : "Rename"
                enabled: nameIn.text.trim() !== ""
                onClicked: sheet.submit()
            }
            Btn { visible: sheet.mode === "delete"; kind: "danger"; icon: "trash"; text: "Delete"; onClicked: { sheet.mode = ""; fa.removeSelected(); } }
        }
    }
}
