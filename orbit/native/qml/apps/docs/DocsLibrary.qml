import QtQuick
import QtQuick.Layouts
import Orbit
import "../../js/docs.js" as D

// Library home: recent documents, places (Documents, Downloads, USB drives), every document
// found there, filter chips by kind, a name filter; and a folder browser.
Screen {
    id: lib
    signal open(string path, string kind)
    signal forget(string path)
    property var recent: []
    property string filter: "all"
    property string query: ""
    property string folder: ""               // "" = overview, else a folder being browsed
    property var found: []                   // documents under Documents + Downloads
    property var drives: []                  // USB drives under /media
    property var entries: []                 // the folder being browsed
    readonly property bool wide: width >= 700

    function back() {
        if (folder === "") return false;
        var up = D.parent(folder);
        var roots = [Files.home + "/Documents", Files.home + "/Downloads"].concat(drives.map(function (d) { return d.path; }));
        folder = roots.indexOf(folder) >= 0 || !Files.allowed(up) ? "" : up;
        return true;
    }
    function scan() {
        var seen = {}, out = [];
        [Files.home + "/Documents", Files.home + "/Downloads", Files.home + "/Desktop"].forEach(function (dir) {
            D.KINDS.forEach(function (k) {
                Files.find(dir, k, 400).forEach(function (f) { if (!seen[f.path]) { seen[f.path] = true; out.push(f); } });
            });
        });
        out.sort(function (a, b) { return b.modified - a.modified; });
        found = out;
        var dv = [];
        Files.list("/media").forEach(function (d) {
            if (!d.dir) return;
            var inner = Files.list(d.path).filter(function (x) { return x.dir; });
            // /media/<user>/<drive> (udisks) or /media/<drive>
            var files = Files.list(d.path).filter(function (x) { return !x.dir; });
            if (inner.length && !files.length && inner.length <= 4) inner.forEach(function (x) { dv.push(x); });
            else dv.push(d);
        });
        drives = dv;
    }
    function browse(dir) { folder = dir; }
    onFolderChanged: entries = folder ? Files.list(folder).filter(function (e) { return e.dir || D.KINDS.indexOf(e.kind) >= 0; }) : []
    onVisibleChanged: if (visible) { scan(); if (folder) folderChanged(); }
    Component.onCompleted: scan()

    function matches(f) {
        if (filter !== "all" && f.kind !== filter) return false;
        return query === "" || f.name.toLowerCase().indexOf(query.toLowerCase()) >= 0;
    }
    readonly property var recentShown: recent.filter(function (r) { return lib.matches(r) && Docs.exists(r.path); }).slice(0, 12)
    readonly property var listShown: (folder ? entries : found).filter(function (f) { return (folder && f.dir) || lib.matches(f); })
    function count(k) { return found.filter(function (f) { return k === "all" || f.kind === k; }).length; }

    // ─── header
    Item {
        width: parent.width
        height: head.height
        RowLayout {
            id: head
            width: parent.width
            spacing: Theme.s3
            Btn { visible: lib.folder !== ""; kind: "ghost"; icon: "back"; iconSize: 22; onClicked: lib.back() }
            Column {
                Layout.fillWidth: true
                spacing: 2
                MonoLabel { text: lib.folder ? "Browsing" : Qt.formatDate(new Date(Store.now), "dddd d MMMM") }
                Txt {
                    width: parent.width
                    text: lib.folder ? D.fileName(lib.folder) : "Documents"
                    lines: 1
                    font.pixelSize: lib.wide ? 34 : 28
                    font.weight: Font.Medium
                    font.letterSpacing: -1.1
                }
            }
            Btn { kind: "ghost"; icon: "refresh"; onClicked: { lib.scan(); if (lib.folder) lib.folderChanged(); Store.toast("info", lib.found.length + " documents"); } }
        }
    }

    Input {
        id: search
        width: parent.width
        placeholderText: lib.folder ? "Filter this folder" : "Find a document by name"
        onTextChanged: lib.query = text.trim()
    }

    // ─── filters
    Flickable {
        width: parent.width
        height: 40
        contentWidth: chips.width
        clip: true
        boundsBehavior: Flickable.StopAtBounds
        Row {
            id: chips
            spacing: Theme.s2
            Repeater {
                model: D.FILTERS
                Chip {
                    required property var modelData
                    text: modelData.name
                    count: lib.folder ? "" : String(lib.count(modelData.id))
                    checked: lib.filter === modelData.id
                    onClicked: lib.filter = modelData.id
                }
            }
        }
    }

    // ─── recent
    SectionHead { visible: !lib.folder && lib.recentShown.length > 0; title: "Recent" }
    ListView {
        visible: !lib.folder && lib.recentShown.length > 0
        width: parent.width
        height: 214
        orientation: ListView.Horizontal
        spacing: Theme.s3
        clip: true
        boundsBehavior: Flickable.StopAtBounds
        model: lib.recentShown
        delegate: Card {
            id: rc
            required property var modelData
            width: 164
            height: 214
            Rectangle {
                id: paper
                x: 10; y: 10
                width: parent.width - 20
                height: 128
                radius: Theme.r - 4
                color: Theme.surface2
                clip: true
                Image {
                    visible: rc.modelData.kind === "pdf" && Docs.pdfSupported
                    anchors.fill: parent
                    anchors.margins: 8
                    fillMode: Image.PreserveAspectCrop
                    verticalAlignment: Image.AlignTop
                    asynchronous: true
                    sourceSize.width: 300
                    source: visible ? "image://docs/thumb/" + encodeURIComponent(rc.modelData.path) : ""
                }
                DocsKind { visible: rc.modelData.kind !== "pdf"; anchors.centerIn: parent; name: rc.modelData.name; kind: rc.modelData.kind; size: 46 }
            }
            Column {
                anchors.top: paper.bottom
                anchors.topMargin: 10
                x: 14
                width: parent.width - 28
                spacing: 4
                Txt { width: parent.width; text: D.base(rc.modelData.name); lines: 2; font.pixelSize: Theme.tSm + 1; font.weight: Font.Medium }
                MonoLabel { width: parent.width; text: D.ext(rc.modelData.name) + " · " + D.ago(rc.modelData.at, Store.now) }
            }
            Press { onClicked: lib.open(rc.modelData.path, rc.modelData.kind) }
        }
    }

    // ─── places
    SectionHead { visible: !lib.folder; title: "Places" }
    Flow {
        visible: !lib.folder
        width: parent.width
        spacing: Theme.s3
        Repeater {
            model: [
                { name: "Documents", path: Files.home + "/Documents", icon: "edit" },
                { name: "Downloads", path: Files.home + "/Downloads", icon: "down" }
            ].concat(lib.drives.map(function (d) { return { name: d.name, path: d.path, icon: "devices", usb: true }; }))
            .concat(lib.drives.length ? [] : [{ name: "USB drive", path: "", icon: "devices", usb: true }])
            Card {
                id: pc
                required property var modelData
                width: lib.wide ? (parent.width - 2 * Theme.s3) / 3 : (parent.width - Theme.s3) / 2
                height: 72
                opacity: pc.modelData.path ? 1 : 0.55
                RowLayout {
                    anchors.fill: parent
                    anchors.leftMargin: Theme.s4
                    anchors.rightMargin: Theme.s4
                    spacing: Theme.s3
                    Rectangle {
                        width: 40; height: 40; radius: 20
                        color: pc.modelData.usb ? Theme.accentSoft : Theme.strongSoft
                        Icon { anchors.centerIn: parent; name: pc.modelData.icon; size: 19; color: pc.modelData.usb ? Theme.accent : Theme.strong }
                    }
                    Column {
                        Layout.fillWidth: true
                        spacing: 2
                        Txt { width: parent.width; text: pc.modelData.name; lines: 1; font.weight: Font.Medium }
                        MonoLabel { width: parent.width; text: pc.modelData.path ? (pc.modelData.usb ? "USB" : "On this tablet") : "None connected" }
                    }
                }
                Press { enabled: pc.modelData.path !== ""; onClicked: lib.browse(pc.modelData.path) }
            }
        }
    }

    // ─── documents (everything found, or the folder being browsed)
    SectionHead {
        title: lib.folder ? lib.folder.replace(Files.home, "~") : (lib.filter === "all" ? "All documents" : D.FILTERS.filter(function (f) { return f.id === lib.filter; })[0].name)
        extra: String(lib.listShown.length)
    }
    Empty {
        visible: lib.listShown.length === 0
        icon: "edit"
        text: lib.query ? "Nothing matches “" + lib.query + "”." : lib.folder ? "No documents in this folder." : "No documents yet. Files you save to Documents or Downloads show up here."
    }
    Card {
        visible: lib.listShown.length > 0
        width: parent.width
        height: list.height
        Column {
            id: list
            width: parent.width
            Repeater {
                model: lib.listShown.slice(0, 300)
                Row1 {
                    id: row
                    required property var modelData
                    required property int index
                    last: index === Math.min(lib.listShown.length, 300) - 1
                    onClicked: row.modelData.dir ? lib.browse(row.modelData.path) : lib.open(row.modelData.path, row.modelData.kind)
                    Item {
                        Layout.preferredWidth: 36
                        Layout.preferredHeight: 44
                        DocsKind { visible: !row.modelData.dir; anchors.centerIn: parent; name: row.modelData.name; kind: row.modelData.kind; size: 34 }
                        Item {
                            visible: !!row.modelData.dir
                            anchors.centerIn: parent
                            width: 34; height: 28
                            Rectangle { width: 16; height: 10; radius: 4; color: Theme.surface3 }
                            Rectangle { y: 5; width: 34; height: 23; radius: 6; color: Theme.surface3 }
                            Rectangle { x: 24; y: 18; width: 6; height: 6; radius: 3; color: Theme.accent }
                        }
                    }
                    Column {
                        Layout.fillWidth: true
                        spacing: 3
                        Txt { width: parent.width; text: row.modelData.name; lines: 1; font.weight: Font.Medium }
                        MonoLabel {
                            width: parent.width
                            text: row.modelData.dir ? "Folder" : (D.KIND_NAME[row.modelData.kind] || "") + " · " + D.size(row.modelData.size) + " · " + D.ago(row.modelData.modified, Store.now)
                                  + (!lib.folder ? " · " + D.fileName(D.parent(row.modelData.path)) : "")
                        }
                    }
                    Icon { name: "chevron"; size: 18; color: Theme.text3 }
                }
            }
        }
    }
}
