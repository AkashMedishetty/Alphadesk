import QtQuick
import QtQuick.Layouts
import Orbit

// Browser: start page with address/search, bookmarks, history and open tabs. Pages render in
// Chromium windows (orbit-app web); "◀ Orbit" on every page comes back here.
Item {
    id: br
    function back() { return false; }
    property var bookmarks: Store.parse(Native.load("bookmarks")) || [
        { title: "Google", url: "https://www.google.com/", color: "#4285f4" },
        { title: "Gmail", url: "https://mail.google.com/", color: "#ea4335" },
        { title: "Calendar", url: "https://calendar.google.com/", color: "#1a73e8" },
        { title: "YouTube", url: "https://www.youtube.com/", color: "#ff0000" },
        { title: "Maps", url: "https://maps.google.com/", color: "#34a853" },
        { title: "Drive", url: "https://drive.google.com/", color: "#f4b400" },
        { title: "Canva", url: "https://www.canva.com/", color: "#00c4cc" },
        { title: "Wikipedia", url: "https://en.wikipedia.org/", color: "#636466" }
    ]
    property var history: Store.parse(Native.load("history")) || []
    property var tabs: []
    property bool editing: false

    function toUrl(t) {
        t = t.trim();
        if (/^https?:\/\//i.test(t)) return t;
        if (/^[\w-]+(\.[\w-]+)+(:\d+)?(\/\S*)?$/.test(t) && t.indexOf(" ") < 0) return "https://" + t;
        return "https://www.google.com/search?q=" + encodeURIComponent(t);
    }
    function go(t) {
        if (!t.trim()) return;
        var url = toUrl(t);
        var h = [{ url: url, title: t.trim(), at: Date.now() }].concat(history.filter(function (x) { return x.url !== url; })).slice(0, 60);
        history = h;
        Native.save("history", JSON.stringify(h));
        addr.text = "";
        Store.device("POST", "/apps/web", { url: url }).then(function () { Qt.callLater(br.refreshTabs); }, function (e) { Store.toast("urgent", e.message); });
    }
    function refreshTabs() {
        Store.device("GET", "/apps/windows").then(function (r) { br.tabs = r.windows || []; }, function () { br.tabs = []; });
    }
    function focusTab(t) { Store.device("POST", "/apps/focus", { id: t.id }).then(null, function (e) { Store.toast("urgent", e.message); }); }
    function closeTab(t) { Store.device("POST", "/apps/close", { id: t.id }).then(function () { Qt.callLater(br.refreshTabs); }, function (e) { Store.toast("urgent", e.message); }); }
    function saveBookmarks() { Native.save("bookmarks", JSON.stringify(bookmarks)); }
    function host(u) { var m = /^https?:\/\/([^\/]+)/.exec(u); return m ? m[1].replace(/^www\./, "") : u; }
    onVisibleChanged: if (visible) refreshTabs()
    Timer { interval: 5000; running: br.visible; repeat: true; onTriggered: br.refreshTabs() }

    Screen {
        anchors.fill: parent
        gap: Theme.s5
        // address bar
        Rectangle {
            width: parent.width
            height: 56
            radius: 28
            color: Theme.surface
            border.width: 1
            border.color: addr.activeFocus ? Theme.accent : Theme.line2
            RowLayout {
                anchors.fill: parent
                anchors.leftMargin: 20
                anchors.rightMargin: 8
                spacing: 10
                Icon { name: "search"; size: 20; color: Theme.text3 }
                Input {
                    id: addr
                    Layout.fillWidth: true
                    background: null
                    leftPadding: 0
                    placeholderText: "Search or type a web address"
                    inputMethodHints: Qt.ImhUrlCharactersOnly | Qt.ImhNoAutoUppercase | Qt.ImhNoPredictiveText
                    onAccepted: br.go(text)
                }
                Btn { kind: "primary"; icon: "send"; iconStroke: 2.2; enabled: addr.text.trim() !== ""; onClicked: br.go(addr.text) }
            }
        }

        SectionHead { visible: br.tabs.length > 0; title: "Open tabs · " + br.tabs.length }
        Flow {
            visible: br.tabs.length > 0
            width: parent.width
            spacing: 10
            Repeater {
                model: br.tabs
                Rectangle {
                    required property var modelData
                    width: 280; height: 52; radius: 14
                    color: Theme.surface
                    border.width: 1; border.color: Theme.line
                    RowLayout {
                        anchors.fill: parent
                        anchors.leftMargin: 14
                        anchors.rightMargin: 4
                        Icon { name: "link"; size: 16; color: Theme.text3 }
                        Txt { Layout.fillWidth: true; text: modelData.title || "Tab"; lines: 1; font.pixelSize: Theme.tSm }
                        Btn { kind: "ghost"; small: true; icon: "x"; onClicked: br.closeTab(modelData) }
                    }
                    MouseArea { anchors.fill: parent; anchors.rightMargin: 44; onClicked: br.focusTab(modelData) }
                }
            }
        }

        SectionHead {
            title: "Bookmarks"
            Btn { small: true; kind: "ghost"; text: br.editing ? "Done" : "Edit"; onClicked: br.editing = !br.editing }
        }
        Grid {
            width: parent.width
            columns: 6
            rowSpacing: 18
            columnSpacing: Math.max(0, (width - 6 * 96) / 5)
            Repeater {
                model: br.bookmarks
                Item {
                    required property var modelData
                    required property int index
                    width: 96; height: 92
                    Rectangle {
                        width: 58; height: 58; radius: 18
                        anchors.horizontalCenter: parent.horizontalCenter
                        color: modelData.color || Theme.accent
                        Txt { anchors.centerIn: parent; text: (modelData.title || "?").charAt(0).toUpperCase(); color: "#ffffff"; font.pixelSize: 26; font.weight: Font.Bold }
                        Rectangle {
                            visible: br.editing
                            x: parent.width - 16; y: -6; width: 22; height: 22; radius: 11; color: Theme.urgent
                            Icon { anchors.centerIn: parent; name: "x"; size: 12; stroke: 2.4; color: "#ffffff" }
                        }
                    }
                    Txt { y: 66; width: parent.width; horizontalAlignment: Text.AlignHCenter; text: modelData.title; lines: 1; font.pixelSize: Theme.tXs }
                    MouseArea {
                        anchors.fill: parent
                        onClicked: {
                            if (br.editing) { var b = br.bookmarks.slice(); b.splice(index, 1); br.bookmarks = b; br.saveBookmarks(); }
                            else br.go(modelData.url);
                        }
                    }
                }
            }
            Item {
                width: 96; height: 92
                Rectangle {
                    width: 58; height: 58; radius: 18; anchors.horizontalCenter: parent.horizontalCenter
                    color: "transparent"; border.width: 1.5; border.color: Theme.line2
                    Icon { anchors.centerIn: parent; name: "plus"; size: 24; color: Theme.text2 }
                }
                Txt { y: 66; width: parent.width; horizontalAlignment: Text.AlignHCenter; text: "Add"; font.pixelSize: Theme.tXs; color: Theme.text2 }
                MouseArea { anchors.fill: parent; onClicked: { addSheet.visible = true; bmTitle.text = ""; bmUrl.text = ""; } }
            }
        }

        SectionHead {
            visible: br.history.length > 0
            title: "History"
            Btn { small: true; kind: "ghost"; text: "Clear"; onClicked: { br.history = []; Native.save("history", ""); } }
        }
        Card {
            visible: br.history.length > 0
            width: parent.width
            implicitHeight: hl.implicitHeight
            Column {
                id: hl
                width: parent.width
                Repeater {
                    model: br.history.slice(0, 12)
                    Row1 {
                        required property var modelData
                        required property int index
                        last: index === Math.min(12, br.history.length) - 1
                        onClicked: br.go(modelData.url)
                        Icon { name: "clock"; size: 16; color: Theme.text3 }
                        Column {
                            Layout.fillWidth: true
                            Txt { width: parent.width; text: modelData.title; lines: 1; font.weight: Font.Medium }
                            Txt { width: parent.width; text: br.host(modelData.url); lines: 1; color: Theme.text3; font.pixelSize: Theme.tXs }
                        }
                        Btn {
                            small: true; kind: "ghost"; icon: "plus"
                            onClicked: { br.bookmarks = br.bookmarks.concat([{ title: br.host(modelData.url), url: modelData.url, color: "#596273" }]); br.saveBookmarks(); Store.toast("success", "Bookmarked"); }
                        }
                    }
                }
            }
        }
    }

    Sheet {
        id: addSheet
        visible: false
        title: "Add a bookmark"
        onClosed: visible = false
        Field { label: "Name"; Input { id: bmTitle; placeholderText: "Supplier portal" } }
        Field { label: "Address"; Input { id: bmUrl; placeholderText: "example.com"; inputMethodHints: Qt.ImhUrlCharactersOnly | Qt.ImhNoAutoUppercase } }
        Row {
            spacing: 8
            Repeater {
                model: ["#4285f4", "#ea4335", "#34a853", "#f4b400", "#9b6bff", "#00c4cc", "#f08a4b", "#596273"]
                Rectangle { required property string modelData; width: 34; height: 34; radius: 17; color: modelData; border.width: addSheet.color === modelData ? 3 : 0; border.color: Theme.text; MouseArea { anchors.fill: parent; onClicked: addSheet.color = modelData } }
            }
        }
        property string color: "#4285f4"
        Btn {
            width: parent.width; kind: "primary"; text: "Add"
            enabled: bmTitle.text.trim() !== "" && bmUrl.text.trim() !== ""
            onClicked: { br.bookmarks = br.bookmarks.concat([{ title: bmTitle.text.trim(), url: br.toUrl(bmUrl.text), color: addSheet.color }]); br.saveBookmarks(); addSheet.visible = false; }
        }
        Btn { width: parent.width; icon: "plus"; text: "Add as an app on the home screen"; enabled: bmTitle.text.trim() !== "" && bmUrl.text.trim() !== ""
              onClicked: { Sys.installApp({ id: "web-" + Date.now(), name: bmTitle.text.trim(), icon: "link", color: addSheet.color, kind: "web", url: br.toUrl(bmUrl.text) }); addSheet.visible = false; } }
    }
}
