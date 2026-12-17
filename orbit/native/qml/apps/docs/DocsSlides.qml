import QtQuick
import QtQuick.Layouts
import QtQuick.Controls.Basic
import Orbit
import "../../js/docs.js" as D

// .pptx: one slide at a time with a filmstrip (a rail beside it when wide), a slide sorter
// grid, speaker notes, and presenter mode.
Item {
    id: sv
    property var file: null
    signal closed()
    property var info: ({})
    property int current: 0
    property bool sorter: false
    property bool presenting: false
    property bool menu: false
    property bool demoLaser: false      // headless tests: show the laser dot
    readonly property var slides: info.slides || []
    readonly property real ratio: info.ratio || 16 / 9
    readonly property bool wide: width >= 760 && width > height

    function back() {
        if (presenting) { presenting = false; return true; }
        if (menu) { menu = false; return true; }
        if (sorter) { sorter = false; return true; }
        return false;
    }
    function go(i) { current = D.clamp(i, 0, slides.length - 1); }
    function test(cmd) {
        cmd.split(";").forEach(function (c) {
            if (c === "sorter") sorter = true;
            else if (c === "present") presenting = true;
            else if (c === "laser") demoLaser = true;
            else if (c.indexOf("slide:") === 0) go(parseInt(c.slice(6)) - 1);
        });
    }
    onFileChanged: if (file) info = Docs.openPptx(file.path)
    Component.onDestruction: if (info.handle) Docs.close(info.handle)

    Rectangle { anchors.fill: parent; color: Theme.bg2 }

    DocsBar {
        id: bar
        z: 2
        title: sv.info.title || (sv.file ? D.base(sv.file.name) : "")
        meta: "Presentation · " + sv.slides.length + (sv.slides.length === 1 ? " slide" : " slides")
        onBack: sv.closed()
        Btn { kind: sv.sorter ? "primary" : "ghost"; icon: "devices"; enabled: sv.slides.length > 0; onClicked: sv.sorter = !sv.sorter }
        Btn { kind: "ghost"; icon: "more"; onClicked: sv.menu = true }
        Btn { kind: "accent"; icon: "play"; text: bar.width >= 470 ? "Present" : ""; enabled: sv.slides.length > 0; onClicked: sv.presenting = true }
    }

    Empty {
        visible: !!sv.info.error
        anchors.centerIn: parent
        width: Math.min(420, parent.width - 32)
        bare: true
        icon: "alert"
        text: sv.info.error || ""
    }

    // ─── slide sorter
    GridView {
        id: sorterGrid
        visible: sv.sorter
        anchors.top: bar.bottom
        anchors.bottom: parent.bottom
        anchors.left: parent.left
        anchors.right: parent.right
        anchors.margins: Theme.s4
        clip: true
        readonly property int cols: Math.max(2, Math.floor(width / 230))
        cellWidth: width / cols
        cellHeight: (cellWidth - 16) / sv.ratio + 44
        model: sv.slides
        delegate: Item {
            id: sc
            required property var modelData
            required property int index
            width: sorterGrid.cellWidth
            height: sorterGrid.cellHeight
            Rectangle {
                id: frame
                x: 8; y: 8
                width: parent.width - 16
                height: width / sv.ratio
                color: "transparent"
                radius: 6
                border.width: sc.index === sv.current ? 2 : 1
                border.color: sc.index === sv.current ? Theme.accent : Theme.line2
                DocsSlide { anchors.fill: parent; anchors.margins: 2; slide: sc.modelData; ratio: sv.ratio; thumb: true; opacity: sc.modelData.hidden ? 0.45 : 1 }
            }
            Row {
                anchors.top: frame.bottom
                anchors.topMargin: 8
                x: 10
                spacing: 8
                MonoLabel { text: D.pad2(sc.index + 1); color: sc.index === sv.current ? Theme.accent : Theme.text3 }
                Txt { width: sc.width - 60; text: sc.modelData.hidden ? "Hidden" : (sc.modelData.title || ""); lines: 1; font.pixelSize: Theme.tXs; color: Theme.text2 }
            }
            MouseArea { anchors.fill: parent; onClicked: { sv.current = sc.index; sv.sorter = false; } }
        }
    }

    // ─── slide + filmstrip
    Item {
        id: main
        visible: !sv.sorter && sv.slides.length > 0
        anchors.top: bar.bottom
        anchors.bottom: parent.bottom
        width: parent.width

        ListView {
            id: strip
            orientation: sv.wide ? ListView.Vertical : ListView.Horizontal
            x: 0
            y: sv.wide ? 0 : main.height - height
            width: sv.wide ? 176 : main.width
            height: sv.wide ? main.height : 96
            clip: true
            spacing: 10
            topMargin: 12; bottomMargin: 12; leftMargin: 12; rightMargin: 12
            model: sv.slides
            currentIndex: sv.current
            onCurrentIndexChanged: positionViewAtIndex(currentIndex, ListView.Contain)
            highlightFollowsCurrentItem: false
            delegate: Item {
                id: fs
                required property var modelData
                required property int index
                width: sv.wide ? strip.width - 24 : (strip.height - 24) * sv.ratio + 28
                height: sv.wide ? (width - 28) / sv.ratio + 4 : strip.height - 24
                MonoLabel { y: 2; text: D.pad2(fs.index + 1); color: fs.index === sv.current ? Theme.accent : Theme.text3 }
                Rectangle {
                    x: 26
                    width: parent.width - 28
                    height: width / sv.ratio
                    color: "transparent"
                    radius: 4
                    border.width: fs.index === sv.current ? 2 : 1
                    border.color: fs.index === sv.current ? Theme.accent : Theme.line2
                    DocsSlide { anchors.fill: parent; anchors.margins: 2; slide: fs.modelData; ratio: sv.ratio; thumb: true; opacity: fs.modelData.hidden ? 0.45 : 1 }
                }
                MouseArea { anchors.fill: parent; onClicked: sv.current = fs.index }
            }
            Rectangle {
                visible: sv.wide
                anchors.right: parent.right
                width: 1; height: parent.height
                color: Theme.line
            }
        }

        Item {
            id: stageArea
            x: sv.wide ? strip.width : 0
            width: main.width - x
            height: sv.wide ? main.height : main.height - strip.height
            readonly property bool showNotes: !sv.wide && height > 520 && notesText.text !== ""
            readonly property real slideMaxH: height - 76 - (showNotes ? 150 : 0)
            DocsSlide {
                id: stage
                anchors.horizontalCenter: parent.horizontalCenter
                // the slide, counter and notes sit as one group, centred in the space
                y: Math.max(20, (stageArea.height - (height + 76 + (stageArea.showNotes ? 150 : 0))) / 2)
                width: Math.min(stageArea.width - (stageArea.width >= 600 ? 64 : 24), stageArea.slideMaxH * sv.ratio)
                slide: sv.slides[sv.current] || null
                ratio: sv.ratio
                Rectangle { anchors.fill: parent; color: "transparent"; border.width: 1; border.color: Theme.line2 }
                MouseArea {
                    anchors.fill: parent
                    property real sx: 0
                    onPressed: function (m) { sx = m.x; }
                    onReleased: function (m) {
                        var dx = m.x - sx;
                        if (dx < -50) sv.go(sv.current + 1);
                        else if (dx > 50) sv.go(sv.current - 1);
                    }
                }
            }
            Rectangle {
                id: cap
                anchors.horizontalCenter: parent.horizontalCenter
                anchors.top: stage.bottom
                anchors.topMargin: 14
                height: 48
                width: capRow.implicitWidth + 12
                radius: height / 2
                color: Theme.surface
                border.width: 1
                border.color: Theme.line2
                Row {
                    id: capRow
                    anchors.centerIn: parent
                    Btn { kind: "ghost"; small: false; icon: "back"; enabled: sv.current > 0; onClicked: sv.go(sv.current - 1) }
                    MonoLabel { anchors.verticalCenter: parent.verticalCenter; width: implicitWidth + 16; horizontalAlignment: Text.AlignHCenter; color: Theme.text; text: "Slide " + (sv.current + 1) + " / " + sv.slides.length }
                    Btn { kind: "ghost"; icon: "chevron"; enabled: sv.current < sv.slides.length - 1; onClicked: sv.go(sv.current + 1) }
                }
            }
            Card {
                visible: stageArea.showNotes
                anchors.top: cap.bottom
                anchors.topMargin: 14
                anchors.horizontalCenter: parent.horizontalCenter
                width: stage.width
                height: Math.min(130, notesCol.implicitHeight + 28)
                clip: true
                Column {
                    id: notesCol
                    x: 16; y: 14
                    width: parent.width - 32
                    spacing: 6
                    MonoLabel { text: "Notes" }
                    Txt { id: notesText; width: parent.width; text: (sv.slides[sv.current] || {}).notes || ""; color: Theme.text2; font.pixelSize: Theme.tSm }
                }
            }
        }
    }

    Sheet {
        visible: sv.menu
        title: sv.file ? sv.file.name : ""
        onClosed: sv.menu = false
        Card {
            width: parent.width
            height: mcol.height
            Column {
                id: mcol
                width: parent.width
                Row1 {
                    onClicked: { Docs.copyText(sv.info.text); sv.menu = false; Store.toast("success", "Slide text copied"); }
                    Icon { name: "copy" }
                    Txt { Layout.fillWidth: true; text: "Copy slide text" }
                }
                Row1 {
                    last: true
                    onClicked: { sv.menu = false; Sys.open("work"); Store.ask((sv.info.title || sv.file.name) + "\n\n" + String(sv.info.text).slice(0, 8000)); }
                    Icon { name: "spark" }
                    Txt { Layout.fillWidth: true; text: "Send to Orbit" }
                }
            }
        }
    }

    Loader {
        anchors.fill: parent
        z: 20
        active: sv.presenting
        sourceComponent: DocsPresenter {
            slides: sv.slides
            ratio: sv.ratio
            start: sv.current
            demoLaser: sv.demoLaser
            onEnded: function (at) { sv.current = at; sv.presenting = false; }
        }
    }
}
