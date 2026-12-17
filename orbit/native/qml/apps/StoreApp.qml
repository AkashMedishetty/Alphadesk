import QtQuick
import QtQuick.Layouts
import QtQuick.Controls.Basic
import Orbit
import "../js/catalogue.js" as K
import "../js/glyphs.js" as G

// App Store: add curated web apps, scenes and Orbit shortcuts to Home (js/catalogue.js), see and
// remove what is installed (Sys.customApps), or add any website as an app.
Item {
    id: st

    component Gl: Icon { property string g: "dot"; source: G.url(g, color, stroke) }
    // The Home screen's tile: warm surface, hairline, violet monoline glyph (or the app's tint).
    component Tile: Rectangle {
        id: tl
        property var app: ({})
        property int size: 52
        width: size
        height: size
        radius: size * 0.3
        color: Theme.surface
        border.width: 1
        border.color: Theme.line2
        Icon { anchors.centerIn: parent; name: tl.app.icon || "link"; size: Math.round(tl.size * 0.44); color: tl.app.tint && tl.app.color ? tl.app.color : Theme.strong }
    }

    readonly property bool wide: width >= 720
    readonly property bool narrow: width < 560
    property string tab: "discover"
    property string query: ""
    readonly property var installedIds: { var m = {}; Sys.customApps.forEach(function (a) { m[a.id] = true; }); return m; }
    readonly property var matches: {
        var q = query.trim().toLowerCase();
        return K.APPS.filter(function (a) {
            return !q || (a.name + " " + a.blurb + " " + K.detail(a)).toLowerCase().indexOf(q) >= 0;
        });
    }
    readonly property var sections: {
        var out = [];
        K.CATEGORIES.forEach(function (c) {
            var items = st.matches.filter(function (a) { return a.cat === c.id; });
            if (items.length) out.push({ name: c.name, items: items });
        });
        return out;
    }

    function install(a) { Sys.installApp(K.manifest(a)); }
    function remove(a) {
        var m = a;
        Sys.uninstallApp(a.id);
        Store.toast("info", a.name + " removed from Home", { label: "Undo", run: function () { Sys.installApp(m); } });
    }
    function back() {
        if (tab !== "discover") { tab = "discover"; return true; }
        if (query) { query = ""; return true; }
        return false;
    }

    Screen {
        id: screen
        anchors.fill: parent
        gap: Theme.s5

        // head: title + search
        RowLayout {
            width: parent.width
            spacing: Theme.s3
            Txt { Layout.fillWidth: !st.wide; text: "App Store"; lines: 1; font.pixelSize: 34; font.weight: Font.Medium; font.letterSpacing: -1.1 }
            Item { visible: st.wide; Layout.fillWidth: true }
            Rectangle {
                visible: st.wide && st.tab === "discover"
                Layout.preferredWidth: 320
                height: 44
                radius: 22
                color: Theme.surface
                border.width: 1
                border.color: searchWide.activeFocus ? Theme.accent : Theme.line2
                RowLayout {
                    anchors.fill: parent
                    anchors.leftMargin: 16
                    anchors.rightMargin: 4
                    Icon { name: "search"; size: 17; color: Theme.text3 }
                    Input { id: searchWide; Layout.fillWidth: true; implicitHeight: 42; background: null; leftPadding: 0; placeholderText: "Search apps"; text: st.query; onTextChanged: st.query = text }
                    Btn { visible: st.query !== ""; kind: "ghost"; small: true; icon: "x"; onClicked: st.query = "" }
                }
            }
        }

        Flow {
            width: parent.width
            spacing: Theme.s2
            Chip { text: "Discover"; checked: st.tab === "discover"; onClicked: st.tab = "discover" }
            Chip { text: "Installed"; count: Sys.customApps.length ? String(Sys.customApps.length) : ""; checked: st.tab === "installed"; onClicked: st.tab = "installed" }
            Chip { text: "Add a website"; checked: st.tab === "add"; onClicked: { st.tab = "add"; form.reset(); } }
        }

        // ─────────────── discover ───────────────
        Rectangle {
            visible: !st.wide && st.tab === "discover"
            width: parent.width
            height: 46
            radius: 23
            color: Theme.surface
            border.width: 1
            border.color: searchNarrow.activeFocus ? Theme.accent : Theme.line2
            RowLayout {
                anchors.fill: parent
                anchors.leftMargin: 16
                anchors.rightMargin: 4
                Icon { name: "search"; size: 17; color: Theme.text3 }
                Input { id: searchNarrow; Layout.fillWidth: true; implicitHeight: 44; background: null; leftPadding: 0; placeholderText: "Search apps"; text: st.query; onTextChanged: st.query = text }
                Btn { visible: st.query !== ""; kind: "ghost"; small: true; icon: "x"; onClicked: st.query = "" }
            }
        }
        Txt {
            visible: st.tab === "discover" && st.query === ""
            width: parent.width
            text: "Web apps open in their own window with a way back to Orbit. Scenes and shortcuts set up the tablet or ask Orbit in one tap."
            color: Theme.text2
            font.pixelSize: Theme.tSm + 1
        }
        Txt { visible: st.tab === "discover" && st.sections.length === 0; text: "Nothing matches “" + st.query.trim() + "”."; color: Theme.text3 }

        Repeater {
            model: st.tab === "discover" ? st.sections : []
            Column {
                id: sec
                required property var modelData
                width: screen.innerWidth
                spacing: Theme.s3
                SectionHead { title: sec.modelData.name; extra: String(sec.modelData.items.length) }
                Grid {
                    id: cards
                    width: parent.width
                    columns: st.wide ? 2 : 1
                    columnSpacing: Theme.s3
                    rowSpacing: Theme.s3
                    Repeater {
                        model: sec.modelData.items
                        Card {
                            id: card
                            required property var modelData
                            readonly property bool installed: !!st.installedIds[modelData.id]
                            width: (cards.width - (cards.columns - 1) * cards.columnSpacing) / cards.columns
                            height: 84
                            RowLayout {
                                anchors.fill: parent
                                anchors.leftMargin: Theme.s4
                                anchors.rightMargin: Theme.s4
                                spacing: Theme.s3
                                Tile { app: card.modelData }
                                Column {
                                    Layout.fillWidth: true
                                    spacing: 3
                                    Txt { width: parent.width; text: card.modelData.name; lines: 1; font.weight: Font.Medium }
                                    Txt { width: parent.width; text: card.modelData.blurb; lines: 1; color: Theme.text2; font.pixelSize: Theme.tSm }
                                    MonoLabel { width: parent.width; text: K.detail(card.modelData); font.capitalization: card.modelData.kind === "web" ? Font.MixedCase : Font.AllUppercase }
                                }
                                Btn {
                                    small: true
                                    kind: card.installed ? "" : "primary"
                                    icon: card.installed ? "" : "plus"
                                    text: card.installed ? "Open" : "Add"
                                    onClicked: card.installed ? Sys.open(card.modelData.id) : st.install(card.modelData)
                                }
                            }
                            // added: the brand dot on the tile's corner
                            Rectangle { visible: card.installed; x: Theme.s4 + 52 - 9; y: (card.height - 52) / 2 - 3; width: 12; height: 12; radius: 6; color: Theme.accent; border.width: 2; border.color: Theme.surface }
                        }
                    }
                }
            }
        }

        // ─────────────── installed ───────────────
        Column {
            visible: st.tab === "installed"
            width: parent.width
            spacing: Theme.s3
            Txt { visible: Sys.customApps.length === 0; width: parent.width; text: "Nothing added yet. Apps you add from Discover, or websites you add, appear here and on Home."; color: Theme.text3 }
            Card {
                visible: Sys.customApps.length > 0
                width: parent.width
                height: instCol.implicitHeight
                Column {
                    id: instCol
                    width: parent.width
                    Repeater {
                        model: Sys.customApps
                        Row1 {
                            required property var modelData
                            required property int index
                            last: index === Sys.customApps.length - 1
                            minH: 72
                            onClicked: Sys.open(modelData.id)
                            Tile { app: modelData; size: 46 }
                            Column {
                                Layout.fillWidth: true
                                spacing: 3
                                Txt { width: parent.width; text: modelData.name; lines: 1; font.weight: Font.Medium }
                                MonoLabel { width: parent.width; text: K.detail(modelData); font.capitalization: modelData.kind === "web" ? Font.MixedCase : Font.AllUppercase }
                            }
                            Btn { small: true; text: "Open"; visible: !st.narrow; onClicked: Sys.open(modelData.id) }
                            Btn { small: true; kind: "ghost"; icon: "trash"; text: st.narrow ? "" : "Remove"; onClicked: st.remove(modelData) }
                        }
                    }
                }
            }
        }

        // ─────────────── add a website ───────────────
        Item {
            id: form
            visible: st.tab === "add"
            width: parent.width
            height: formGrid.implicitHeight
            property string color: K.PALETTE[0].color
            property bool tint: false
            property string icon: "link"
            readonly property string url: {
                var t = siteUrl.text.trim();
                if (!t) return "";
                if (/^https?:\/\//i.test(t)) return t;
                return /^[\w-]+(\.[\w-]+)+(:\d+)?(\/\S*)?$/.test(t) ? "https://" + t : "";
            }
            readonly property string name: siteName.text.trim() || (url ? K.host(url).split(".")[0].replace(/^./, function (c) { return c.toUpperCase(); }) : "")
            readonly property var preview: ({ name: name || "Website", icon: icon, color: color, tint: tint })
            function reset() { siteName.text = ""; siteUrl.text = ""; color = K.PALETTE[0].color; tint = false; icon = "link"; }
            function submit() {
                if (!url || !name) return;
                var id = K.slug(name, function (x) { return !!Sys.appById(x); });
                var m = { id: id, name: name, icon: icon, color: color, kind: "web", url: url };
                if (tint) m.tint = true;
                if (Sys.installApp(m)) { reset(); st.tab = "installed"; }
            }

            GridLayout {
                id: formGrid
                width: parent.width
                columns: st.wide ? 2 : 1
                columnSpacing: Theme.s7
                rowSpacing: Theme.s5

                Column {
                    Layout.fillWidth: true
                    Layout.alignment: Qt.AlignTop
                    spacing: Theme.s4
                    Field { label: "Address"; Input { id: siteUrl; placeholderText: "supplier-portal.example.com"; inputMethodHints: Qt.ImhUrlCharactersOnly | Qt.ImhNoAutoUppercase | Qt.ImhNoPredictiveText } }
                    Field { label: "Name on Home"; hint: siteName.text.trim() === "" && form.name ? "Leave empty to use “" + form.name + "”." : ""; Input { id: siteName; placeholderText: "Supplier portal"; maximumLength: 24 } }
                    Txt { visible: siteUrl.text.trim() !== "" && !form.url; text: "That does not look like a web address."; color: Theme.urgent; font.pixelSize: Theme.tSm }
                    Column {
                        width: parent.width
                        spacing: Theme.s2
                        Txt { text: "Colour"; color: Theme.text2; font.pixelSize: Theme.tXs; font.weight: Font.DemiBold }
                        Flow {
                            width: parent.width
                            spacing: Theme.s2
                            Repeater {
                                model: K.PALETTE
                                Item {
                                    required property var modelData
                                    readonly property bool on: form.color === modelData.color && form.tint === modelData.tint
                                    width: 44; height: 44
                                    Rectangle { anchors.centerIn: parent; width: 40; height: 40; radius: 20; color: "transparent"; border.width: parent.on ? 2 : 0; border.color: Theme.accent }
                                    Rectangle {
                                        anchors.centerIn: parent
                                        width: 30; height: 30; radius: 15
                                        color: modelData.tint ? modelData.color : Theme.strong
                                    }
                                    MouseArea { anchors.fill: parent; onClicked: { form.color = modelData.color; form.tint = modelData.tint; } }
                                }
                            }
                        }
                    }
                    Column {
                        width: parent.width
                        spacing: Theme.s2
                        Txt { text: "Icon"; color: Theme.text2; font.pixelSize: Theme.tXs; font.weight: Font.DemiBold }
                        Flow {
                            width: parent.width
                            spacing: 6
                            Repeater {
                                model: K.ICONS
                                Rectangle {
                                    required property string modelData
                                    readonly property bool on: form.icon === modelData
                                    width: 46; height: 46; radius: 23
                                    color: on ? Theme.strongSoft : "transparent"
                                    border.width: on ? 0 : 1
                                    border.color: Theme.line
                                    Icon { anchors.centerIn: parent; name: modelData; size: 19; color: parent.on ? Theme.strong : Theme.text2 }
                                    MouseArea { anchors.fill: parent; onClicked: form.icon = modelData }
                                }
                            }
                        }
                    }
                }

                // preview, as it will sit on Home
                Card {
                    Layout.fillWidth: !st.wide
                    Layout.preferredWidth: st.wide ? 280 : -1
                    Layout.alignment: Qt.AlignTop
                    implicitHeight: pv.implicitHeight + 2 * Theme.s5
                    Column {
                        id: pv
                        x: Theme.s5
                        y: Theme.s5
                        width: parent.width - 2 * Theme.s5
                        spacing: Theme.s4
                        MonoLabel { text: "On Home" }
                        Column {
                            anchors.horizontalCenter: parent.horizontalCenter
                            spacing: 8
                            Tile { anchors.horizontalCenter: parent.horizontalCenter; app: form.preview; size: 64 }
                            Txt { anchors.horizontalCenter: parent.horizontalCenter; text: form.preview.name; font.pixelSize: Theme.tXs + 1 }
                        }
                        Txt { width: parent.width; horizontalAlignment: Text.AlignHCenter; text: form.url ? K.host(form.url) : "Type an address to begin."; color: Theme.text3; font.pixelSize: Theme.tSm; lines: 1 }
                        Btn { width: parent.width; kind: "primary"; icon: "plus"; text: "Add to Home"; enabled: !!form.url && !!form.name; onClicked: form.submit() }
                    }
                }
            }
        }
    }
}
