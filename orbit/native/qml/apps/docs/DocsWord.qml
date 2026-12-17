import QtQuick
import QtQuick.Layouts
import QtQuick.Controls.Basic
import Orbit
import "../../js/docs.js" as D

// .docx as a clean reading view: headings, paragraphs with bold / italic / underline, lists,
// tables, pictures and page breaks, in one calm column. Copy the text or send it to Orbit.
Item {
    id: wv
    property var file: null
    signal closed()
    property var info: ({})
    property real textScale: Number(Native.load("docs.textsize") || 1)
    readonly property real base: 16 * textScale
    property bool menu: false

    function back() {
        if (menu) { menu = false; return true; }
        return false;
    }
    onFileChanged: if (file) info = Docs.openDocx(file.path)
    Component.onDestruction: if (info.handle) Docs.close(info.handle)
    function test(cmd) {
        cmd.split(";").forEach(function (c) {
            if (c.indexOf("scroll:") === 0) fl.contentY = Math.min(parseFloat(c.slice(7)), Math.max(0, fl.contentHeight - fl.height));
            else if (c === "menu") menu = true;
        });
    }
    function setScale(s) { textScale = D.clamp(Math.round(s * 100) / 100, 0.8, 1.6); Native.save("docs.textsize", String(textScale)); }
    /** "@1.25@" size tokens → pixels at the current text size. */
    function sized(html) {
        var h = String(html || "").replace(/@([0-9.]+)@/g, function (m, v) { return Math.round(parseFloat(v) * wv.base) + "px"; });
        // the document's own text colours, lifted so they read on night ink
        if (Theme.dark) h = h.replace(/color:(#[0-9a-fA-F]{6})/g, function (m, c) { return "color:" + Qt.lighter(c, 1.7); });
        return h;
    }
    readonly property var blocks: info.blocks || []
    readonly property int words: (info.text || "").split(/\s+/).filter(function (w) { return w.length; }).length

    Rectangle { anchors.fill: parent; color: Theme.bg }

    DocsBar {
        id: bar
        z: 2
        title: wv.info.title || (wv.file ? D.base(wv.file.name) : "")
        meta: "Document" + (wv.words ? " · " + wv.words + " words" : "")
        onBack: wv.closed()
        Btn { kind: "ghost"; text: "A−"; visible: bar.width >= 420; enabled: wv.textScale > 0.8; onClicked: wv.setScale(wv.textScale - 0.1) }
        Btn { kind: "ghost"; text: "A+"; visible: bar.width >= 420; enabled: wv.textScale < 1.6; onClicked: wv.setScale(wv.textScale + 0.1) }
        Btn { kind: "ghost"; icon: "copy"; enabled: !!wv.info.text; onClicked: { Docs.copyText(wv.info.text); Store.toast("success", "Text copied"); } }
        Btn { kind: "ghost"; icon: "more"; onClicked: wv.menu = true }
    }

    Empty {
        visible: !!wv.info.error
        anchors.centerIn: parent
        width: Math.min(420, parent.width - 32)
        bare: true
        icon: "alert"
        text: wv.info.error || ""
    }

    Flickable {
        id: fl
        anchors.top: bar.bottom
        anchors.bottom: parent.bottom
        width: parent.width
        clip: true
        contentHeight: col.height + 120
        boundsBehavior: Flickable.StopAtBounds
        flickDeceleration: 2400
        ScrollBar.vertical: ScrollBar { width: 8 }
        Column {
            id: col
            readonly property real pad: wv.width >= 640 ? 40 : 20
            x: Math.max(pad, (fl.width - 720) / 2)
            y: 28
            width: Math.min(720, fl.width - 2 * pad)
            spacing: wv.base * 0.75
            Repeater {
                model: wv.blocks
                Loader {
                    required property var modelData
                    required property int index
                    width: col.width
                    sourceComponent: ({ h: cHeading, p: cPara, li: cItem, image: cPicture, table: cTable, pagebreak: cBreak, space: cSpace })[modelData.type] || cSpace
                    property var b: modelData
                    property int i: index
                }
            }
        }
    }

    Component {
        id: cHeading
        Text {
            readonly property int lvl: parent ? parent.b.level : 1
            width: parent ? parent.width : 0
            topPadding: parent && parent.i > 0 ? (lvl <= 1 ? wv.base * 1.4 : wv.base * 0.8) : 0
            text: parent ? wv.sized(parent.b.html) : ""
            textFormat: Text.RichText
            wrapMode: Text.Wrap
            color: lvl === 7 ? Theme.text2 : Theme.text
            font.family: Theme.sans
            font.weight: Font.Medium
            font.pixelSize: Math.round(wv.base * ([2.2, 1.65, 1.3, 1.12, 1.05, 1, 1, 1.15][lvl] || 1))
            font.letterSpacing: lvl <= 1 ? -0.8 : -0.2
            lineHeight: 1.12
        }
    }
    Component {
        id: cPara
        Item {
            width: parent ? parent.width : 0
            height: t.height
            readonly property bool quote: parent && parent.b.quote
            Rectangle { visible: parent.quote; width: 3; height: parent.height; radius: 1.5; color: Theme.strong }
            Text {
                id: t
                x: parent.quote ? 18 : 0
                width: parent.width - x
                text: parent.parent ? wv.sized(parent.parent.b.html) : ""
                textFormat: Text.RichText
                wrapMode: Text.Wrap
                color: parent.quote ? Theme.text2 : Theme.text
                linkColor: Theme.accent
                font.family: Theme.sans
                font.pixelSize: wv.base
                font.italic: parent.quote
                lineHeight: 1.4
                horizontalAlignment: ({ center: Text.AlignHCenter, right: Text.AlignRight, justify: Text.AlignJustify })[parent.parent ? parent.parent.b.align : "left"] || Text.AlignLeft
                onLinkActivated: function (l) { Docs.copyText(l); Store.toast("info", "Link copied"); }
            }
        }
    }
    Component {
        id: cItem
        Item {
            readonly property var b: parent ? parent.b : ({})
            width: parent ? parent.width : 0
            height: Math.max(m.height, t.height)
            Text {
                id: m
                x: b.level * wv.base * 1.5
                width: wv.base * 1.8
                text: b.marker || ""
                color: Theme.accent
                font.family: /^[0-9a-zA-Z]/.test(b.marker || "") ? Theme.mono : Theme.sans
                font.pixelSize: /^[0-9a-zA-Z]/.test(b.marker || "") ? wv.base * 0.85 : wv.base
                lineHeight: 1.4
                topPadding: /^[0-9a-zA-Z]/.test(b.marker || "") ? wv.base * 0.1 : 0
            }
            Text {
                id: t
                x: m.x + m.width
                width: parent.width - x
                text: wv.sized(b.html)
                textFormat: Text.RichText
                wrapMode: Text.Wrap
                color: Theme.text
                linkColor: Theme.accent
                font.family: Theme.sans
                font.pixelSize: wv.base
                lineHeight: 1.4
            }
        }
    }
    Component {
        id: cPicture
        Item {
            readonly property var b: parent ? parent.b : ({})
            width: parent ? parent.width : 0
            readonly property real w: Math.min(width, (b.w || 400) * 1.333)
            height: b.src ? w * ((b.h || 300) / (b.w || 400)) : note.height
            Image {
                visible: !!b.src
                x: b.align === "center" ? (parent.width - width) / 2 : b.align === "right" ? parent.width - width : 0
                width: parent.w
                height: parent.height
                source: b.src || ""
                sourceSize.width: Math.round(parent.w * 2)
                asynchronous: true
                fillMode: Image.PreserveAspectFit
                Rectangle { anchors.fill: parent; color: "transparent"; border.width: 1; border.color: Theme.line; radius: 2 }
            }
            Card { id: note; visible: !b.src; width: parent.width; height: 56; color: Theme.surface2; Txt { anchors.centerIn: parent; text: b.note || "Picture"; color: Theme.text3; font.pixelSize: Theme.tSm } }
        }
    }
    Component {
        id: cTable
        Rectangle {
            id: tb
            readonly property var b: parent ? parent.b : ({})
            width: parent ? parent.width : 0
            height: rows.height
            radius: Theme.rSm
            color: Theme.surface
            border.width: 1
            border.color: Theme.line2
            clip: true
            Column {
                id: rows
                width: parent.width
                Repeater {
                    model: tb.b.rows || []
                    Rectangle {
                        id: tr
                        required property var modelData
                        required property int index
                        width: rows.width
                        height: cells.height
                        color: modelData.header ? Theme.surface2 : "transparent"
                        Rectangle { visible: tr.index > 0; width: parent.width; height: 1; color: Theme.line2 }
                        Row {
                            id: cells
                            Repeater {
                                model: tr.modelData.cells
                                Item {
                                    id: cell
                                    required property var modelData
                                    required property int index
                                    readonly property int startCol: { var n = 0; for (var k = 0; k < index; k++) n += tr.modelData.cells[k].span; return n; }
                                    width: { var f = 0; for (var k = startCol; k < startCol + modelData.span && k < tb.b.cols.length; k++) f += tb.b.cols[k]; return rows.width * (f || 1 / tr.modelData.cells.length); }
                                    height: Math.max(ct.implicitHeight + 18, 40)
                                    Rectangle { visible: cell.index > 0; width: 1; height: Math.max(cells.height, parent.height); color: Theme.line2 }
                                    Rectangle { anchors.fill: parent; anchors.margins: 1; visible: cell.modelData.shade && !tr.modelData.header; color: Theme.strongSoft }
                                    Text {
                                        id: ct
                                        x: 10; y: 9
                                        width: parent.width - 20
                                        text: wv.sized(cell.modelData.html)
                                        textFormat: Text.RichText
                                        wrapMode: Text.Wrap
                                        color: Theme.text
                                        font.family: Theme.sans
                                        font.pixelSize: wv.base * 0.92
                                        font.weight: tr.modelData.header ? Font.Medium : Font.Normal
                                        lineHeight: 1.3
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
    Component {
        id: cBreak
        Item {
            width: parent ? parent.width : 0
            height: 48
            Rectangle { anchors.verticalCenter: parent.verticalCenter; width: (parent.width - lab.width) / 2 - 12; height: 1; color: Theme.line2 }
            MonoLabel { id: lab; anchors.centerIn: parent; text: "Page break" }
            Rectangle { anchors.verticalCenter: parent.verticalCenter; anchors.right: parent.right; width: (parent.width - lab.width) / 2 - 12; height: 1; color: Theme.line2 }
        }
    }
    Component { id: cSpace; Item { width: 1; height: 2 } }

    Sheet {
        visible: wv.menu
        title: wv.file ? wv.file.name : ""
        onClosed: wv.menu = false
        Card {
            width: parent.width
            height: mcol.height
            Column {
                id: mcol
                width: parent.width
                Row1 {
                    onClicked: { Docs.copyText(wv.info.text); wv.menu = false; Store.toast("success", "Text copied"); }
                    Icon { name: "copy" }
                    Txt { Layout.fillWidth: true; text: "Copy text" }
                }
                Row1 {
                    onClicked: { wv.menu = false; Sys.open("work"); Store.ask((wv.info.title || wv.file.name) + "\n\n" + String(wv.info.text).slice(0, 8000)); }
                    Icon { name: "spark" }
                    Txt { Layout.fillWidth: true; text: "Send to Orbit" }
                }
                Row1 {
                    last: true
                    tappable: false
                    Icon { name: "edit" }
                    Txt { Layout.fillWidth: true; text: "Text size" }
                    Btn { small: true; text: "A−"; enabled: wv.textScale > 0.8; onClicked: wv.setScale(wv.textScale - 0.1) }
                    MonoLabel { text: Math.round(wv.textScale * 100) + "%" }
                    Btn { small: true; text: "A+"; enabled: wv.textScale < 1.6; onClicked: wv.setScale(wv.textScale + 0.1) }
                }
            }
        }
    }
}
