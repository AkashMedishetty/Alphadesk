import QtQuick
import QtQuick.Layouts
import Orbit
import "../js/catalogue.js" as K
import "../js/glyphs.js" as G
import "../js/time.js" as T

// Browser: start page with address/search, open tabs, bookmarks and history. Pages render in
// Chromium windows (orbit-app web, via the device service); "◀ Orbit" on every page comes back here.
Item {
    id: br

    component Gl: Icon { property string g: "dot"; source: G.url(g, color, stroke) }

    readonly property bool wide: width >= 720
    readonly property bool narrow: width < 560
    property var bookmarks: (Store.parse(Native.load("bookmarks")) || [
        { title: "Google", url: "https://www.google.com/" },
        { title: "Gmail", url: "https://mail.google.com/" },
        { title: "Calendar", url: "https://calendar.google.com/" },
        { title: "YouTube", url: "https://www.youtube.com/" },
        { title: "Maps", url: "https://maps.google.com/" },
        { title: "Drive", url: "https://drive.google.com/" },
        { title: "Canva", url: "https://www.canva.com/" },
        { title: "Wikipedia", url: "https://en.wikipedia.org/" }
    ])
    property var history: Store.parse(Native.load("history")) || []
    property var tabs: []
    property bool editing: false
    readonly property var suggestions: {
        var q = addr.text.trim().toLowerCase();
        if (!q) return [];
        var seen = {}, out = [];
        bookmarks.concat(history).forEach(function (x) {
            if (out.length >= 5 || seen[x.url]) return;
            if ((x.title + " " + x.url).toLowerCase().indexOf(q) >= 0) { seen[x.url] = true; out.push(x); }
        });
        return out;
    }

    function toUrl(t) {
        t = t.trim();
        if (/^https?:\/\//i.test(t)) return t;
        if (/^[\w-]+(\.[\w-]+)+(:\d+)?(\/\S*)?$/.test(t) && t.indexOf(" ") < 0) return "https://" + t;
        return "https://www.google.com/search?q=" + encodeURIComponent(t);
    }
    function go(t, title) {
        if (!t.trim()) return;
        var url = toUrl(t);
        var h = [{ url: url, title: title || t.trim(), at: Date.now() }].concat(history.filter(function (x) { return x.url !== url; })).slice(0, 60);
        history = h;
        Native.save("history", JSON.stringify(h));
        addr.text = "";
        addr.focus = false;
        Store.device("POST", "/apps/web", { url: url }).then(function () { Qt.callLater(br.refreshTabs); }, function (e) { Store.toast("urgent", e.message); });
    }
    function refreshTabs() {
        Store.device("GET", "/apps/windows").then(function (r) { br.tabs = r.windows || []; }, function () { br.tabs = []; });
    }
    function focusTab(t) { Store.device("POST", "/apps/focus", { id: t.id }).then(null, function (e) { Store.toast("urgent", e.message); }); }
    function closeTab(t) { Store.device("POST", "/apps/close", { id: t.id }).then(function () { Qt.callLater(br.refreshTabs); }, function (e) { Store.toast("urgent", e.message); }); }
    function saveBookmarks() { Native.save("bookmarks", JSON.stringify(bookmarks)); }
    function host(u) { var m = /^https?:\/\/([^\/]+)/.exec(u); return m ? m[1].replace(/^www\./, "") : u; }
    function isBookmarked(u) { return bookmarks.some(function (b) { return b.url === u; }); }
    function addBookmark(title, url) {
        if (isBookmarked(url)) return;
        bookmarks = bookmarks.concat([{ title: title, url: url }]);
        saveBookmarks();
        Store.toast("success", "Bookmarked " + title);
    }
    function removeBookmark(i) { var b = bookmarks.slice(); b.splice(i, 1); bookmarks = b; saveBookmarks(); }
    function addAsApp(title, url) {
        var id = K.slug(title, function (x) { return !!Sys.appById(x); });
        return Sys.installApp({ id: id, name: title, icon: "link", color: K.BRAND, kind: "web", url: url });
    }
    function back() {
        if (sheet.visible) { sheet.visible = false; return true; }
        if (editing) { editing = false; return true; }
        if (addr.text) { addr.text = ""; return true; }
        return false;
    }
    onVisibleChanged: if (visible) refreshTabs()
    Component.onCompleted: refreshTabs()
    Timer { interval: 5000; running: br.visible; repeat: true; onTriggered: br.refreshTabs() }

    Screen {
        id: screen
        anchors.fill: parent
        gap: Theme.s5

        ScreenHead { title: "Browser" }

        // address / search
        Column {
            width: parent.width
            spacing: Theme.s2
            Rectangle {
                width: parent.width
                height: 56
                radius: 28
                color: Theme.surface
                border.width: addr.activeFocus ? 1.5 : 1
                border.color: addr.activeFocus ? Theme.accent : Theme.line2
                RowLayout {
                    anchors.fill: parent
                    anchors.leftMargin: 20
                    anchors.rightMargin: 6
                    spacing: 10
                    Gl { g: "globe"; size: 19; color: Theme.text3 }
                    Input {
                        id: addr
                        Layout.fillWidth: true
                        implicitHeight: 52
                        background: null
                        leftPadding: 0
                        placeholderText: "Search or type a web address"
                        inputMethodHints: Qt.ImhUrlCharactersOnly | Qt.ImhNoAutoUppercase | Qt.ImhNoPredictiveText
                        onAccepted: br.go(text)
                    }
                    Btn { visible: addr.text !== ""; kind: "ghost"; small: true; icon: "x"; onClicked: addr.text = "" }
                    Btn { kind: "primary"; icon: "send"; iconStroke: 2.2; enabled: addr.text.trim() !== ""; onClicked: br.go(addr.text) }
                }
            }
            // matches from bookmarks and history while typing
            Card {
                visible: br.suggestions.length > 0
                width: parent.width
                height: sugCol.implicitHeight
                Column {
                    id: sugCol
                    width: parent.width
                    Repeater {
                        model: br.suggestions
                        Row1 {
                            required property var modelData
                            required property int index
                            last: index === br.suggestions.length - 1
                            minH: 50
                            padV: Theme.s2
                            onClicked: br.go(modelData.url, modelData.title)
                            Gl { g: br.isBookmarked(modelData.url) ? "bookmark" : "history"; size: 16; color: Theme.text3 }
                            Txt { Layout.fillWidth: true; text: modelData.title; lines: 1 }
                            MonoLabel { text: br.host(modelData.url); font.capitalization: Font.MixedCase; Layout.maximumWidth: 220 }
                        }
                    }
                }
            }
        }

        // open tabs
        SectionHead { visible: br.tabs.length > 0; title: "Open tabs"; extra: String(br.tabs.length) }
        Grid {
            id: tabGrid
            visible: br.tabs.length > 0
            width: parent.width
            columns: br.wide ? 3 : br.narrow ? 1 : 2
            spacing: Theme.s3
            Repeater {
                model: br.tabs
                Card {
                    required property var modelData
                    width: (tabGrid.width - (tabGrid.columns - 1) * tabGrid.spacing) / tabGrid.columns
                    height: 60
                    radius: 30
                    RowLayout {
                        anchors.fill: parent
                        anchors.leftMargin: 18
                        anchors.rightMargin: 6
                        spacing: 10
                        Dot { tone: "accent" }
                        Txt { Layout.fillWidth: true; text: modelData.title || "Tab"; lines: 1; font.pixelSize: Theme.tSm + 1; font.weight: Font.Medium }
                        Btn { kind: "ghost"; icon: "x"; onClicked: br.closeTab(modelData) }
                    }
                    MouseArea { anchors.fill: parent; anchors.rightMargin: 52; onClicked: br.focusTab(modelData) }
                }
            }
        }

        // bookmarks: tiles like the Home screen's
        SectionHead {
            title: "Bookmarks"
            Btn { small: true; kind: "ghost"; text: br.editing ? "Done" : "Edit"; onClicked: br.editing = !br.editing }
        }
        Grid {
            id: bmGrid
            width: parent.width
            readonly property int cell: 100
            columns: Math.max(3, Math.floor((width + 8) / cell))
            rowSpacing: Theme.s4
            columnSpacing: Math.max(0, (width - columns * cell) / Math.max(1, columns - 1))
            Repeater {
                model: br.bookmarks
                Item {
                    id: bm
                    required property var modelData
                    required property int index
                    width: bmGrid.cell
                    height: 96
                    Rectangle {
                        id: bmTile
                        width: 60; height: 60; radius: 18
                        anchors.horizontalCenter: parent.horizontalCenter
                        color: Theme.surface
                        border.width: 1
                        border.color: Theme.line2
                        Txt { anchors.centerIn: parent; text: (bm.modelData.title || "?").charAt(0).toUpperCase(); color: Theme.strong; font.pixelSize: 24; font.weight: Font.Medium }
                        Behavior on scale { NumberAnimation { duration: Theme.med; easing.type: Easing.OutBack; easing.overshoot: 2 } }
                        Rectangle {
                            visible: br.editing
                            x: parent.width - 17; y: -7; width: 24; height: 24; radius: 12
                            color: Theme.urgent
                            Icon { anchors.centerIn: parent; name: "x"; size: 12; stroke: 2.6; color: Theme.badgeInk }
                        }
                    }
                    Txt { y: 70; width: parent.width; horizontalAlignment: Text.AlignHCenter; text: bm.modelData.title; lines: 1; font.pixelSize: Theme.tXs + 1 }
                    MouseArea {
                        anchors.fill: parent
                        onPressedChanged: bmTile.scale = pressed ? 0.9 : 1
                        onClicked: br.editing ? br.removeBookmark(bm.index) : br.go(bm.modelData.url, bm.modelData.title)
                        onPressAndHold: sheet.openFor(bm.modelData, bm.index)
                    }
                }
            }
            Item {
                width: bmGrid.cell
                height: 96
                Rectangle {
                    width: 60; height: 60; radius: 30
                    anchors.horizontalCenter: parent.horizontalCenter
                    color: "transparent"
                    border.width: 1.5
                    border.color: Theme.line2
                    Icon { anchors.centerIn: parent; name: "plus"; size: 22; color: Theme.text2 }
                }
                Txt { y: 70; width: parent.width; horizontalAlignment: Text.AlignHCenter; text: "Add"; font.pixelSize: Theme.tXs + 1; color: Theme.text2 }
                MouseArea { anchors.fill: parent; onClicked: sheet.openFor(null, -1) }
            }
        }

        // history
        SectionHead {
            visible: br.history.length > 0
            title: "History"
            Btn { small: true; kind: "ghost"; text: "Clear"; onClicked: { br.history = []; Native.save("history", ""); } }
        }
        Card {
            visible: br.history.length > 0
            width: parent.width
            height: hl.implicitHeight
            Column {
                id: hl
                width: parent.width
                Repeater {
                    model: br.history.slice(0, 12)
                    Row1 {
                        required property var modelData
                        required property int index
                        last: index === Math.min(12, br.history.length) - 1
                        onClicked: br.go(modelData.url, modelData.title)
                        Gl { g: "history"; size: 17; color: Theme.text3 }
                        Column {
                            Layout.fillWidth: true
                            spacing: 2
                            Txt { width: parent.width; text: modelData.title; lines: 1; font.weight: Font.Medium }
                            Txt { width: parent.width; text: br.host(modelData.url); lines: 1; color: Theme.text3; font.pixelSize: Theme.tXs }
                        }
                        MonoLabel { visible: !br.narrow; text: T.relative(modelData.at, Store.now) }
                        Item {
                            implicitWidth: 44; implicitHeight: 44
                            readonly property bool on: br.isBookmarked(modelData.url)
                            Gl { anchors.centerIn: parent; g: "bookmark"; size: 18; color: parent.on ? Theme.accent : Theme.text3 }
                            MouseArea { anchors.fill: parent; onClicked: if (!parent.on) br.addBookmark(br.host(modelData.url), modelData.url) }
                        }
                    }
                }
            }
        }
        Txt { visible: br.history.length === 0 && br.tabs.length === 0; text: "Pages you visit will be listed here."; color: Theme.text3; font.pixelSize: Theme.tSm }
    }

    // ─── add a bookmark / edit one / add it as an app ───
    Sheet {
        id: sheet
        visible: false
        property int index: -1
        title: index >= 0 ? "Bookmark" : "Add a bookmark"
        onClosed: visible = false
        function openFor(b, i) {
            index = i;
            bmTitle.text = b ? b.title : "";
            bmUrl.text = b ? b.url : "";
            visible = true;
        }
        readonly property bool ok: bmTitle.text.trim() !== "" && bmUrl.text.trim() !== ""
        Field { label: "Name"; Input { id: bmTitle; placeholderText: "Supplier portal"; maximumLength: 24 } }
        Field { label: "Address"; Input { id: bmUrl; placeholderText: "example.com"; inputMethodHints: Qt.ImhUrlCharactersOnly | Qt.ImhNoAutoUppercase | Qt.ImhNoPredictiveText } }
        RowLayout {
            width: parent.width
            spacing: Theme.s2
            Btn {
                visible: sheet.index >= 0
                kind: "danger"
                icon: "trash"
                text: "Remove"
                onClicked: { br.removeBookmark(sheet.index); sheet.visible = false; }
            }
            Item { Layout.fillWidth: true }
            Btn {
                icon: "plus"
                text: "Add as an app"
                enabled: sheet.ok
                onClicked: { if (br.addAsApp(bmTitle.text.trim(), br.toUrl(bmUrl.text))) sheet.visible = false; }
            }
            Btn {
                kind: "primary"
                text: sheet.index >= 0 ? "Save" : "Add bookmark"
                enabled: sheet.ok
                onClicked: {
                    var item = { title: bmTitle.text.trim(), url: br.toUrl(bmUrl.text) };
                    var b = br.bookmarks.slice();
                    if (sheet.index >= 0) b[sheet.index] = item; else b.push(item);
                    br.bookmarks = b;
                    br.saveBookmarks();
                    sheet.visible = false;
                }
            }
        }
    }
}
