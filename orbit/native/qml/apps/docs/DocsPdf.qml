import QtQuick
import QtQuick.Window
import QtQuick.Layouts
import QtQuick.Controls.Basic
import Orbit
import "../../js/docs.js" as D

// PDF: continuous scroll, pinch / double-tap / button zoom, pages rendered on demand by Poppler at
// device resolution, page thumbnails, page jump, text search with highlights.
Item {
    id: pv
    property var file: null
    signal closed()
    property var info: ({})
    readonly property int pages: info.pages || 0
    property real zoom: 1
    property int page: 0
    property bool thumbs: false
    property bool searching: false
    property var hits: []
    property int hit: -1
    property bool jumping: false
    property bool menu: false
    readonly property real dpr: Screen.devicePixelRatio
    readonly property real gap: 14
    readonly property real baseW: Math.min(fl.width - 2 * (fl.width >= 640 ? 28 : 12), 860)
    property var tops: []           // page tops at zoom 1
    property real total: 0

    function back() {
        if (menu) { menu = false; return true; }
        if (jumping) { jumping = false; return true; }
        if (thumbs && !wideThumbs) { thumbs = false; return true; }
        if (searching) { closeSearch(); return true; }
        if (zoom > 1.01) { setZoom(1, fl.width / 2, 0); return true; }
        return false;
    }
    onFileChanged: if (file) {
        info = Docs.openPdf(file.path);
        if (info.error) return;
        layoutPages();
    }
    Component.onDestruction: if (info.handle) Docs.close(info.handle)
    onBaseWChanged: layoutPages()

    function layoutPages() {
        if (!pages || baseW <= 0) return;
        var t = [], y = gap;
        for (var i = 0; i < pages; i++) { t.push(y); y += baseW * info.sizes[i].h / info.sizes[i].w + gap; }
        // keep the current page in place when the width changes
        var p = page;
        tops = t;
        total = y;
        Qt.callLater(function () { pv.goTo(p, 0, false); });
    }
    function pageH(i) { return baseW * info.sizes[i].h / info.sizes[i].w; }
    function goTo(i, frac, center) {
        i = D.clamp(i, 0, pages - 1);
        var y = tops[i] * zoom + (frac || 0) * pageH(i) * zoom - (center ? fl.height / 3 : pv.gap);
        fl.contentY = D.clamp(y, 0, Math.max(0, fl.contentHeight - fl.height));
        page = i;
    }
    function updatePage() {
        var y = (fl.contentY + fl.height / 3) / zoom, p = 0;
        for (var i = 0; i < tops.length; i++) { if (tops[i] <= y) p = i; else break; }
        page = p;
    }
    function setZoom(z, cx, cy) {
        // keep the content point under (cx, cy) (view coordinates) where it is
        z = D.clamp(z, 1, 5);
        var px = fl.contentX + cx, py = fl.contentY + cy, r = z / zoom;
        zoom = z;
        fl.contentX = Math.max(0, px * r - cx);
        fl.contentY = Math.max(0, py * r - cy);
    }
    function runSearch(t) {
        hits = Docs.searchPdf(info.handle, t).map(function (h, i) { return Object.assign({ i: i }, h); });
        hit = hits.length ? 0 : -1;
        if (hit >= 0) goTo(hits[0].page, hits[0].y, true);
    }
    function step(d) {
        if (!hits.length) return;
        hit = (hit + d + hits.length) % hits.length;
        goTo(hits[hit].page, hits[hit].y, true);
    }
    function closeSearch() { searching = false; hits = []; hit = -1; }
    function test(cmd) {
        cmd.split(";").forEach(function (c) {
            if (c === "thumbs") thumbs = true;
            else if (c.indexOf("find:") === 0) { searching = true; findField.text = c.slice(5); runSearch(c.slice(5)); }
            else if (c.indexOf("zoom:") === 0) setZoom(parseFloat(c.slice(5)), fl.width / 2, fl.height / 3);
            else if (c.indexOf("page:") === 0) goTo(parseInt(c.slice(5)) - 1, 0, false);
            else if (c === "jump") jumping = true;
        });
    }

    Rectangle { anchors.fill: parent; color: Theme.bg2 }

    DocsBar {
        id: bar
        z: 3
        title: pv.info.title || (pv.file ? D.base(pv.file.name) : "")
        meta: pv.pages ? "PDF · " + pv.pages + (pv.pages === 1 ? " page" : " pages") : "PDF"
        onBack: pv.closed()
        Btn { kind: "ghost"; icon: "search"; enabled: pv.pages > 0; onClicked: { pv.searching = !pv.searching; if (pv.searching) findField.forceActiveFocus(); else pv.closeSearch(); } }
        Btn { kind: pv.thumbs ? "primary" : "ghost"; icon: "screen"; enabled: pv.pages > 0; onClicked: pv.thumbs = !pv.thumbs }
        Btn { kind: "ghost"; icon: "more"; onClicked: pv.menu = true }
    }

    // ─── search row
    Rectangle {
        id: findRow
        z: 3
        anchors.top: bar.bottom
        width: parent.width
        height: pv.searching ? 62 : 0
        visible: height > 0
        clip: true
        color: Theme.bg
        Behavior on height { NumberAnimation { duration: Theme.med; easing.type: Theme.easeOut } }
        RowLayout {
            anchors.fill: parent
            anchors.leftMargin: Theme.s4
            anchors.rightMargin: Theme.s4
            spacing: Theme.s2
            Input {
                id: findField
                Layout.fillWidth: true
                placeholderText: "Find in this PDF"
                onAccepted: pv.runSearch(text)
            }
            MonoLabel { text: pv.hits.length ? (pv.hit + 1) + " / " + pv.hits.length : (findField.text && pv.hit < 0 && pv.hits.length === 0 ? "0" : ""); }
            Btn { kind: "ghost"; icon: "down"; rotation: 180; enabled: pv.hits.length > 0; onClicked: pv.step(-1) }
            Btn { kind: "ghost"; icon: "down"; enabled: pv.hits.length > 0; onClicked: pv.step(1) }
        }
        Rectangle { anchors.bottom: parent.bottom; width: parent.width; height: 1; color: Theme.line }
    }

    readonly property bool wideThumbs: width >= 760
    Item {
        id: body
        anchors.top: findRow.bottom
        anchors.bottom: parent.bottom
        width: parent.width

        Empty {
            visible: !!pv.info.error
            anchors.centerIn: parent
            width: Math.min(420, parent.width - 32)
            bare: true
            icon: "alert"
            text: pv.info.error || ""
        }

        // ─── thumbnails: a rail beside the pages when wide, a grid over them when narrow
        Rectangle {
            id: rail
            visible: pv.thumbs && pv.pages > 0
            width: pv.wideThumbs ? 188 : parent.width
            height: parent.height
            z: 2
            color: Theme.bg
            Rectangle { anchors.right: parent.right; width: 1; height: parent.height; color: Theme.line }
            GridView {
                id: grid
                anchors.fill: parent
                anchors.margins: Theme.s3
                clip: true
                readonly property int cols: pv.wideThumbs ? 1 : Math.max(2, Math.floor(width / 150))
                cellWidth: width / cols
                cellHeight: cellWidth * 1.35 + 26
                model: pv.pages
                currentIndex: pv.page
                delegate: Item {
                    id: th
                    required property int index
                    width: grid.cellWidth
                    height: grid.cellHeight
                    readonly property real ar: pv.info.sizes[index].h / pv.info.sizes[index].w
                    Rectangle {
                        id: tpaper
                        anchors.horizontalCenter: parent.horizontalCenter
                        y: 6
                        height: grid.cellWidth * 1.35 - 12
                        width: Math.min(grid.cellWidth - 24, height / th.ar)
                        color: Theme.surface
                        border.width: th.index === pv.page ? 2 : 1
                        border.color: th.index === pv.page ? Theme.accent : Theme.line2
                        Image {
                            anchors.fill: parent
                            anchors.margins: 1
                            asynchronous: true
                            cache: false
                            sourceSize.width: Math.round(width * pv.dpr)
                            source: "image://docs/pdf/" + pv.info.handle + "/" + th.index
                        }
                    }
                    MonoLabel {
                        anchors.horizontalCenter: parent.horizontalCenter
                        anchors.top: tpaper.bottom
                        anchors.topMargin: 6
                        text: D.pad2(th.index + 1)
                        color: th.index === pv.page ? Theme.accent : Theme.text3
                    }
                    MouseArea { anchors.fill: parent; onClicked: { pv.goTo(th.index, 0, false); if (!pv.wideThumbs) pv.thumbs = false; } }
                }
            }
        }

        Flickable {
            id: fl
            x: rail.visible && pv.wideThumbs ? rail.width : 0
            width: parent.width - x
            height: parent.height
            clip: true
            visible: pv.pages > 0
            contentWidth: Math.max(width, (pv.baseW + 2 * (width >= 640 ? 28 : 12)) * pv.zoom)
            contentHeight: pv.total * pv.zoom + 72
            boundsBehavior: Flickable.StopAtBounds
            flickDeceleration: 2400
            maximumFlickVelocity: 6000
            onContentYChanged: pv.updatePage()
            ScrollBar.vertical: ScrollBar { policy: ScrollBar.AsNeeded; width: 8 }

            PinchArea {
                id: pinch
                width: Math.max(fl.contentWidth, fl.width)
                height: Math.max(fl.contentHeight, fl.height)
                property real startZoom: 1
                onPinchStarted: startZoom = pv.zoom
                onPinchUpdated: function (p) {
                    var c = fl.mapFromItem(pinch, p.center.x, p.center.y);
                    pv.setZoom(startZoom * p.scale, c.x, c.y);
                }
                onPinchFinished: fl.returnToBounds()
                MouseArea {
                    anchors.fill: parent
                    onDoubleClicked: function (m) {
                        var c = fl.mapFromItem(pinch, m.x, m.y);
                        pv.setZoom(pv.zoom > 1.4 ? 1 : 2.2, c.x, c.y);
                        fl.returnToBounds();
                    }
                }
                Repeater {
                    model: pv.tops.length
                    Item {
                        id: pg
                        required property int index
                        readonly property real w: pv.baseW * pv.zoom
                        readonly property real h: pv.pageH(index) * pv.zoom
                        x: (fl.contentWidth - w) / 2
                        y: pv.tops[index] * pv.zoom
                        width: w
                        height: h
                        readonly property bool near: y + h > fl.contentY - fl.height && y < fl.contentY + 2 * fl.height
                        readonly property bool onScreen: y + h > fl.contentY && y < fl.contentY + fl.height
                        // the render width, in buckets so zooming does not re-render every step
                        property int renderW: 0
                        function bucket() { var want = w * pv.dpr; renderW = Math.min(4096, Math.ceil(want / 256) * 256); }
                        Component.onCompleted: bucket()
                        onWChanged: renderTimer.restart()
                        Timer { id: renderTimer; interval: 220; onTriggered: pg.bucket() }
                        Rectangle { anchors.fill: parent; anchors.margins: -1; color: Theme.line2 }
                        Rectangle { anchors.fill: parent; color: Theme.surface }
                        Image {
                            // quick low-resolution layer while the sharp one renders
                            anchors.fill: parent
                            asynchronous: true
                            cache: false
                            sourceSize.width: 240
                            source: pg.near && pv.info.handle ? "image://docs/pdf/" + pv.info.handle + "/" + pg.index : ""
                            visible: sharp.status !== Image.Ready
                        }
                        Image {
                            id: sharp
                            anchors.fill: parent
                            asynchronous: true
                            cache: false
                            sourceSize.width: pg.renderW
                            source: pg.near && pg.renderW > 0 ? "image://docs/pdf/" + pv.info.handle + "/" + pg.index : ""
                        }
                        Repeater {
                            model: pv.hits.filter(function (hh) { return hh.page === pg.index; })
                            Rectangle {
                                required property var modelData
                                x: modelData.x * pg.w - 2
                                y: modelData.y * pg.h - 2
                                width: modelData.w * pg.w + 4
                                height: modelData.h * pg.h + 4
                                radius: 3
                                readonly property bool current: modelData.i === pv.hit
                                color: current ? Qt.rgba(Theme.blue.r, Theme.blue.g, Theme.blue.b, 0.34) : Qt.rgba(Theme.blue.r, Theme.blue.g, Theme.blue.b, 0.16)
                                border.width: current ? 1.5 : 0
                                border.color: Theme.blue
                            }
                        }
                    }
                }
            }
        }

        // ─── floating page capsule: ‹ PAGE 3 / 12 › · − 100% +
        Rectangle {
            id: capsule
            visible: pv.pages > 0 && !(pv.thumbs && !pv.wideThumbs)
            anchors.horizontalCenter: fl.horizontalCenter
            anchors.bottom: parent.bottom
            anchors.bottomMargin: Theme.s4
            height: 52
            width: caps.implicitWidth + 16
            radius: height / 2
            color: Theme.surface
            border.width: 1
            border.color: Theme.line2
            Row {
                id: caps
                anchors.centerIn: parent
                spacing: 2
                Btn { kind: "ghost"; icon: "back"; enabled: pv.page > 0; onClicked: pv.goTo(pv.page - 1, 0, false) }
                Item {
                    width: counter.implicitWidth + 20
                    height: 44
                    MonoLabel {
                        id: counter
                        anchors.centerIn: parent
                        text: "Page " + (pv.page + 1) + " / " + pv.pages
                        color: Theme.text
                        font.pixelSize: Theme.tXs
                    }
                    MouseArea { anchors.fill: parent; onClicked: { pv.jumping = true; jumpField.text = ""; jumpField.forceActiveFocus(); } }
                }
                Btn { kind: "ghost"; icon: "chevron"; enabled: pv.page < pv.pages - 1; onClicked: pv.goTo(pv.page + 1, 0, false) }
                Rectangle { visible: fl.width >= 520; width: 1; height: 24; color: Theme.line2; anchors.verticalCenter: parent.verticalCenter }
                Btn { visible: fl.width >= 520; kind: "ghost"; text: "−"; enabled: pv.zoom > 1; onClicked: { pv.setZoom(pv.zoom / 1.25, fl.width / 2, fl.height / 2); fl.returnToBounds(); } }
                MonoLabel { visible: fl.width >= 520; text: Math.round(pv.zoom * 100) + "%"; anchors.verticalCenter: parent.verticalCenter; width: 44; horizontalAlignment: Text.AlignHCenter }
                Btn { visible: fl.width >= 520; kind: "ghost"; icon: "plus"; enabled: pv.zoom < 5; onClicked: pv.setZoom(pv.zoom * 1.25, fl.width / 2, fl.height / 2) }
            }
        }
    }

    // ─── page jump
    Sheet {
        visible: pv.jumping
        title: "Go to page"
        onClosed: pv.jumping = false
        Input {
            id: jumpField
            width: parent.width
            monoFont: true
            inputMethodHints: Qt.ImhDigitsOnly
            placeholderText: "1 – " + pv.pages
            onAccepted: go()
            function go() { var n = parseInt(text); if (n >= 1 && n <= pv.pages) { pv.goTo(n - 1, 0, false); pv.jumping = false; } }
        }
        RowLayout {
            width: parent.width
            Item { Layout.fillWidth: true }
            Btn { kind: "primary"; text: "Go to page"; onClicked: jumpField.go() }
        }
    }

    // ─── more
    Sheet {
        visible: pv.menu
        title: pv.file ? pv.file.name : ""
        onClosed: pv.menu = false
        Card {
            width: parent.width
            height: mcol.height
            Column {
                id: mcol
                width: parent.width
                Row1 {
                    onClicked: { Docs.copyText(Docs.pdfText(pv.info.handle, pv.page)); pv.menu = false; Store.toast("success", "Page " + (pv.page + 1) + " copied"); }
                    Icon { name: "copy" }
                    Txt { Layout.fillWidth: true; text: "Copy text of this page" }
                }
                Row1 {
                    onClicked: { Docs.copyText(Docs.pdfText(pv.info.handle, -1)); pv.menu = false; Store.toast("success", "Text copied"); }
                    Icon { name: "clipboard" }
                    Txt { Layout.fillWidth: true; text: "Copy all text" }
                }
                Row1 {
                    last: true
                    onClicked: { var t = Docs.pdfText(pv.info.handle, -1); pv.menu = false; Sys.open("work"); Store.ask(pv.file.name + "\n\n" + t.slice(0, 8000)); }
                    Icon { name: "spark" }
                    Txt { Layout.fillWidth: true; text: "Send to Orbit" }
                }
            }
        }
    }
}
