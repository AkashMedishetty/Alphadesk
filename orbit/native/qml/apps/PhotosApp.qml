import QtQuick
import QtQuick.Layouts
import QtQuick.Window
import Orbit
import "../js/media.js" as M

// Photos: everything in Pictures, Downloads, DCIM (camera) and on USB drives, grouped by day in a
// grid of async thumbnails. The viewer (ink-black chrome that hides itself): swipe between photos,
// pinch or double-tap to zoom, drag to pan, info, delete, "Show on…". Slideshow for events: full
// screen, a gentle push-and-scale between photos (no fades, no blur), interval of your choice.
Item {
    id: ph
    property string filter: Native.load("photos.filter") || "all"
    property int viewing: -1                  // index into viewList while the viewer is open
    property var viewList: photos             // what the viewer pages through
    property bool showing: false              // slideshow running
    property string sheet: ""                 // "" | info | delete | cast
    readonly property int pad: width >= 640 ? Theme.s7 : Theme.s4

    function back() {
        if (sheet) { sheet = ""; return true; }
        if (showing) { stopShow(); return true; }
        if (viewing >= 0) { viewing = -1; return true; }
        return false;
    }

    readonly property var all: Media.images
    readonly property var sources: {
        var c = {};
        all.forEach(function (f) { var s = M.sourceOf(f.path, Files.home); c[s] = (c[s] || 0) + 1; });
        return c;
    }
    readonly property var chips: {
        var out = [["all", "All", all.length]];
        [["pictures", "Pictures"], ["camera", "Camera"], ["downloads", "Downloads"], ["usb", "USB drive"]].forEach(function (x) {
            if (ph.sources[x[0]]) out.push([x[0], x[1], ph.sources[x[0]]]);
        });
        return out;
    }
    readonly property var photos: filter === "all" || !sources[filter] ? all : all.filter(function (f) { return M.sourceOf(f.path, Files.home) === ph.filter; })
    function setFilter(f) { filter = f; Native.save("photos.filter", f); grid.contentY = 0; }

    // grid geometry and rows: a day heading, then rows of `cols` photos
    readonly property real gridW: width - 2 * pad
    readonly property real gap: 4
    readonly property int cols: Math.max(3, Math.round(gridW / (width >= 640 ? 170 : 130)))
    readonly property real cell: Math.floor((gridW - (cols - 1) * gap) / cols)
    readonly property var rows: {
        var out = [], key = -1, head = null, row = null, now = Date.now();
        for (var i = 0; i < photos.length; i++) {
            var k = M.dayKey(photos[i].modified);
            if (k !== key) { key = k; head = { head: true, label: M.dayLabel(photos[i].modified, now), n: 0 }; out.push(head); row = null; }
            head.n++;
            if (!row || row.items.length === cols) { row = { head: false, items: [] }; out.push(row); }
            row.items.push(i);
        }
        return out;
    }

    function openAt(list, i) {
        viewList = list;
        viewing = i;
        pager.positionViewAtIndex(i, ListView.Beginning);
        pager.currentIndex = i;
        chrome.show();
    }
    readonly property var current: viewing >= 0 && viewing < viewList.length ? viewList[viewing] : null

    function openArgs() {
        var a = Sys.appArgs.photos;
        if (!a || !a.path) return;
        Sys.setArgs("photos", null);
        Media.scan("image", true);
        for (var i = 0; i < all.length; i++) if (all[i].path === a.path) { filter = "all"; openAt(all, i); return; }
        var name = a.path.split("/").pop();
        openAt([{ path: a.path, name: name, modified: Date.now(), size: 0, kind: "image" }], 0);
    }
    Connections { target: Sys; function onAppArgsChanged() { ph.openArgs(); } }
    Component.onCompleted: {
        Media.scan("image");
        openArgs();
        var t = Native.env("ORBIT_TEST_PHOTOS");      // screenshot tests
        if (t === "view" && photos.length) openAt(photos, 0);
        else if (t === "show" && photos.length) startShow(0);
        else if (t && photos.length) { openAt(photos, 0); sheet = t; }
    }
    onVisibleChanged: { if (visible) Media.scan("image"); else if (showing) stopShow(); }

    function remove() {
        var f = current;
        sheet = "";
        if (!f) return;
        var err = Files.remove(f.path);
        if (err) { Store.toast("urgent", err); return; }
        Media.forget(f.path);
        var l = viewList.filter(function (x) { return x.path !== f.path; });
        var i = Math.min(viewing, l.length - 1);
        viewList = l;
        viewing = i;
        if (i >= 0) { pager.positionViewAtIndex(i, ListView.Beginning); pager.currentIndex = i; }
        Store.toast("info", "Photo deleted.");
    }

    // ═══════════════ library ═══════════════
    Column {
        id: head
        x: ph.pad; y: ph.pad - 8
        width: ph.gridW
        spacing: Theme.s4
        ScreenHead {
            title: "Photos"
            MediaBtn { small: true; icon: "slideshow"; text: ph.width >= 480 ? "Slideshow" : ""; enabled: ph.photos.length > 0; onClicked: ph.startShow(0) }
            MediaBtn { small: true; kind: "ghost"; icon: "refresh"; onClicked: Media.scan("image", true) }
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
                    model: ph.chips
                    Chip { required property var modelData; text: modelData[1]; count: String(modelData[2]); checked: ph.filter === modelData[0] || (modelData[0] === "all" && !ph.sources[ph.filter]); onClicked: ph.setFilter(modelData[0]) }
                }
            }
        }
    }
    Empty {
        visible: ph.photos.length === 0
        anchors.top: head.bottom
        anchors.topMargin: Theme.s6
        x: ph.pad
        width: ph.gridW
        icon: "image"
        text: "No photos yet. Save some to Pictures or plug in a USB drive."
    }
    ListView {
        id: grid
        anchors.top: head.bottom
        anchors.topMargin: Theme.s2
        anchors.bottom: parent.bottom
        width: parent.width
        clip: true
        model: ph.rows
        cacheBuffer: 600
        boundsBehavior: Flickable.StopAtBounds
        footer: Item { width: 1; height: Theme.s6 }
        delegate: Item {
            required property var modelData
            x: ph.pad
            width: ph.gridW
            height: modelData.head ? 48 : ph.cell + ph.gap
            RowLayout {
                visible: modelData.head
                anchors.left: parent.left
                anchors.right: parent.right
                anchors.bottom: parent.bottom
                anchors.bottomMargin: 10
                MonoLabel { Layout.fillWidth: true; text: modelData.head ? modelData.label : ""; color: Theme.text2 }
                MonoLabel { text: modelData.head ? modelData.n + (modelData.n === 1 ? " photo" : " photos") : "" }
            }
            Row {
                visible: !modelData.head
                spacing: ph.gap
                Repeater {
                    model: modelData.head ? [] : modelData.items
                    Rectangle {
                        id: tile
                        required property int modelData
                        readonly property var f: ph.photos[modelData]
                        width: ph.cell
                        height: ph.cell
                        color: Theme.surface2
                        Image {
                            anchors.fill: parent
                            source: tile.f ? Files.url(tile.f.path) : ""
                            sourceSize.width: ph.cell
                            sourceSize.height: ph.cell
                            fillMode: Image.PreserveAspectCrop
                            asynchronous: true
                            cache: true
                            autoTransform: true
                            clip: true
                            opacity: status === Image.Ready ? 1 : 0
                            Behavior on opacity { NumberAnimation { duration: Theme.fast } }
                        }
                        Press { pressedScale: 0.96; onClicked: ph.openAt(ph.photos, tile.modelData) }
                    }
                }
            }
        }
    }

    // ═══════════════ viewer ═══════════════
    Rectangle {
        id: viewer
        anchors.fill: parent
        visible: ph.viewing >= 0
        color: Theme.ink
        z: 10

        ListView {
            id: pager
            anchors.fill: parent
            orientation: ListView.Horizontal
            snapMode: ListView.SnapOneItem
            highlightRangeMode: ListView.StrictlyEnforceRange
            highlightMoveDuration: Theme.med
            boundsBehavior: Flickable.StopAtBounds
            cacheBuffer: Math.max(0, width)
            model: viewer.visible ? ph.viewList : []
            interactive: !(currentItem && currentItem.zoomed)
            onCurrentIndexChanged: if (ph.viewing >= 0 && currentIndex >= 0) { ph.viewing = currentIndex; }
            delegate: Item {
                id: page
                required property var modelData
                required property int index
                width: pager.width
                height: pager.height
                readonly property bool zoomed: fl.zoom > 1.02
                onVisibleChanged: fl.zoom = 1
                Flickable {
                    id: fl
                    anchors.fill: parent
                    property real zoom: 1
                    readonly property real iw: img.implicitWidth > 0 ? img.implicitWidth : 1
                    readonly property real ih: img.implicitHeight > 0 ? img.implicitHeight : 1
                    readonly property real fit: Math.min(width / iw, height / ih)
                    contentWidth: Math.max(width, iw * fit * zoom)
                    contentHeight: Math.max(height, ih * fit * zoom)
                    interactive: page.zoomed
                    boundsBehavior: Flickable.StopAtBounds
                    clip: true
                    function zoomAt(z, cx, cy) {
                        var rx = (contentX + cx) / contentWidth, ry = (contentY + cy) / contentHeight;
                        zoom = Math.max(1, Math.min(5, z));
                        contentX = Math.max(0, Math.min(contentWidth - width, rx * contentWidth - cx));
                        contentY = Math.max(0, Math.min(contentHeight - height, ry * contentHeight - cy));
                    }
                    NumberAnimation { id: zoomAnim; target: fl; property: "zoom"; duration: Theme.med; easing.type: Easing.OutQuint }
                    Image {
                        id: img
                        width: fl.iw * fl.fit * fl.zoom
                        height: fl.ih * fl.fit * fl.zoom
                        x: (fl.contentWidth - width) / 2
                        y: (fl.contentHeight - height) / 2
                        source: Files.url(page.modelData.path)
                        sourceSize.width: 2048
                        sourceSize.height: 2048
                        fillMode: Image.PreserveAspectFit
                        asynchronous: true
                        autoTransform: true
                        smooth: true
                        mipmap: true
                    }
                    PinchArea {
                        width: fl.contentWidth
                        height: fl.contentHeight
                        property real z0: 1
                        onPinchStarted: z0 = fl.zoom
                        onPinchUpdated: function (p) { fl.zoomAt(z0 * p.scale, p.center.x - fl.contentX, p.center.y - fl.contentY); }
                        onPinchFinished: fl.returnToBounds()
                    }
                }
                DotLoader { anchors.centerIn: parent; visible: img.status === Image.Loading; color: Theme.warm }
                Txt { anchors.centerIn: parent; visible: img.status === Image.Error; text: "This photo could not be opened."; color: Theme.warm; opacity: 0.7 }
                TapHandler {
                    onTapped: function (pt) {
                        if (tapCount === 2) {
                            single.stop();
                            if (page.zoomed) { zoomAnim.to = 1; zoomAnim.restart(); }
                            else fl.zoomAt(2.5, pt.position.x, pt.position.y);
                        } else single.restart();
                    }
                }
                Timer { id: single; interval: 260; onTriggered: chrome.toggle() }
            }
        }

        // chrome: flat ink bars, hide themselves after a few seconds
        Item {
            id: chrome
            anchors.fill: parent
            property bool shown: true
            opacity: shown ? 1 : 0
            visible: opacity > 0
            Behavior on opacity { NumberAnimation { duration: Theme.med; easing.type: Theme.easeOut } }
            function show() { shown = true; hideT.restart(); }
            function toggle() { shown = !shown; if (shown) hideT.restart(); }
            Timer { id: hideT; interval: 3500; onTriggered: if (!ph.sheet) chrome.shown = false }

            Rectangle {
                width: parent.width
                height: 64
                color: Theme.ink
                RowLayout {
                    anchors.fill: parent
                    anchors.leftMargin: Theme.s3
                    anchors.rightMargin: Theme.s3
                    spacing: Theme.s2
                    MediaBtn { kind: "ink"; icon: "back"; onClicked: ph.viewing = -1 }
                    Column {
                        Layout.fillWidth: true
                        Txt { width: parent.width; text: ph.current ? ph.current.name : ""; lines: 1; color: Theme.warm; font.weight: Font.Medium }
                        MonoLabel { width: parent.width; text: ph.current ? Qt.formatDateTime(new Date(ph.current.modified), "ddd d MMM yyyy · h:mm AP") : ""; color: Theme.warm; opacity: 0.6 }
                    }
                    MediaBtn { kind: "ink"; icon: "info"; onClicked: ph.sheet = "info" }
                    MediaBtn { kind: "ink"; icon: "cast"; text: ph.width >= 700 ? "Show on…" : ""; onClicked: ph.sheet = "cast" }
                    MediaBtn { kind: "ink"; icon: "slideshow"; onClicked: ph.startShow(ph.viewing) }
                    MediaBtn { kind: "ink"; icon: "trash"; onClicked: ph.sheet = "delete" }
                }
            }
            Rectangle {
                anchors.bottom: parent.bottom
                anchors.horizontalCenter: parent.horizontalCenter
                anchors.bottomMargin: Theme.s4
                width: pos.implicitWidth + 28
                height: 30
                radius: 15
                color: Theme.ink
                MonoLabel { id: pos; anchors.centerIn: parent; color: Theme.warm; text: (ph.viewing + 1) + " / " + ph.viewList.length }
            }
        }
    }

    // ─── sheets: info, delete, show on ───
    Sheet {
        visible: ph.sheet === "info"
        side: ph.width >= 640
        title: "Photo info"
        onClosed: ph.sheet = ""
        Card {
            width: parent.width
            height: infoCol.implicitHeight
            Column {
                id: infoCol
                width: parent.width
                Repeater {
                    model: ph.current ? [
                        ["Name", ph.current.name],
                        ["Taken", Qt.formatDateTime(new Date(ph.current.modified), "dddd d MMMM yyyy, h:mm AP")],
                        ["Size", ph.current.size ? M.size(ph.current.size) : "—"],
                        ["Dimensions", dims.text || "—"],
                        ["Folder", M.folder(ph.current.path).replace(Files.home, "Home")]
                    ] : []
                    Row1 {
                        required property var modelData
                        required property int index
                        tappable: false
                        last: index === 4
                        minH: 52
                        MonoLabel { text: modelData[0]; Layout.preferredWidth: 96 }
                        Txt { Layout.fillWidth: true; text: modelData[1]; lines: 2; font.pixelSize: Theme.tSm + 1 }
                    }
                }
            }
        }
        MediaBtn { icon: "folder"; text: "Show in Files"; onClicked: { var p = ph.current.path; ph.sheet = ""; Sys.setArgs("files", { path: M.folder(p) }); Sys.open("files"); } }
    }
    // dimensions, read on demand (ffprobe; blank when it is not installed)
    QtObject {
        id: dims
        property string text: ""
        property string forPath: ""
        property var proc: ShellProcess {
            property string buf: ""
            onOutput: function (t) { buf += t; }
            onFinished: { var m = /(\d+),(\d+)/.exec(buf); dims.text = m ? m[1] + " × " + m[2] : ""; buf = ""; }
        }
    }
    onSheetChanged: if (sheet === "info" && current && dims.forPath !== current.path) {
        dims.forPath = current.path;
        dims.text = "";
        if (!dims.proc.running) dims.proc.run("ffprobe -v quiet -select_streams v:0 -show_entries stream=width,height -of csv=p=0 " + M.shq(current.path));
    }

    Sheet {
        visible: ph.sheet === "delete"
        title: "Delete this photo?"
        onClosed: ph.sheet = ""
        Txt { width: parent.width; text: (ph.current ? ph.current.name : "") + " is removed from the tablet. This cannot be undone."; color: Theme.text2 }
        Row {
            spacing: Theme.s2
            Btn { text: "Cancel"; onClicked: ph.sheet = "" }
            Btn { kind: "danger"; icon: "trash"; text: "Delete photo"; onClicked: ph.remove() }
        }
    }
    Sheet {
        visible: ph.sheet === "cast"
        title: "Show on a screen"
        onClosed: ph.sheet = ""
        Txt { width: parent.width; color: Theme.text2; text: "Sending photos to a room display or projector is coming to Orbit OS. For now, run a slideshow here and turn the tablet to the room." }
        Card {
            visible: Store.devices.length > 0
            width: parent.width
            height: devCol.implicitHeight
            Column {
                id: devCol
                width: parent.width
                Repeater {
                    model: Store.devices.slice(0, 5)
                    Row1 {
                        required property var modelData
                        required property int index
                        tappable: false
                        enabled: false
                        last: index === Math.min(5, Store.devices.length) - 1
                        MediaIcon { name: "cast"; size: 18; color: Theme.text3 }
                        Txt { Layout.fillWidth: true; text: modelData.name; lines: 1; color: Theme.text2 }
                        Pill { text: "Soon" }
                    }
                }
            }
        }
        MediaBtn { kind: "primary"; icon: "slideshow"; text: "Start slideshow here"; onClicked: { ph.sheet = ""; ph.startShow(ph.viewing); } }
    }

    // ═══════════════ slideshow ═══════════════
    property int showAt: 0
    property int interval: Number(Native.load("photos.interval") || 5)
    property bool showShuffle: Native.load("photos.shuffle") === "1"
    property bool showPaused: false
    property var showOrder: []
    function startShow(from) {
        var list = viewing >= 0 ? viewList : photos;
        if (!list.length) return;
        var o = [];
        for (var i = 0; i < list.length; i++) o.push(i);
        if (showShuffle) for (var j = o.length - 1; j > 0; j--) { var r = Math.floor(Math.random() * (j + 1)); var t = o[j]; o[j] = o[r]; o[r] = t; }
        if (showShuffle) { o.splice(o.indexOf(from), 1); o.unshift(from); }
        showOrder = o.map(function (k) { return list[k].path; });
        showAt = showShuffle ? 0 : from;
        if (!showShuffle) showOrder = list.map(function (f) { return f.path; });
        showing = true;
        showPaused = false;
        sheet = "";
        Sys.keepAwake = true;
        slides.begin();
        showChrome.show();
    }
    function stopShow() { showing = false; Sys.keepAwake = false; }
    Connections { target: Sys; function onLockedChanged() { if (Sys.locked && ph.showing) ph.stopShow(); } }

    Rectangle {
        id: slides
        parent: ph.showing ? ph.Window.contentItem : ph
        anchors.fill: parent
        visible: ph.showing
        color: Theme.ink
        z: 150
        clip: true
        property bool front: true          // which slot is on top
        function begin() {
            a.source = Files.url(ph.showOrder[ph.showAt]); a.x = 0; a.scale = 1; a.z = 1;
            b.source = ""; b.z = 0;
            front = true;
            kenA.restart();
            tick.restart();
        }
        function advance(step) {
            if (!ph.showOrder.length) return;
            ph.showAt = (ph.showAt + (step || 1) + ph.showOrder.length) % ph.showOrder.length;
            var inc = front ? b : a, out = front ? a : b;
            inc.source = Files.url(ph.showOrder[ph.showAt]);
            inc.z = 2; out.z = 1;
            inc.x = (step || 1) > 0 ? slides.width : -slides.width;
            inc.scale = 1.06;
            pushIn.target = inc; pushOut.target = out; settle.target = inc;
            pushOut.to = (step || 1) > 0 ? -slides.width * 0.3 : slides.width * 0.3;
            front = !front;
            push.restart();
            tick.restart();
        }
        SlideImage { id: a }
        SlideImage { id: b }
        ParallelAnimation {
            id: push
            NumberAnimation { id: pushIn; property: "x"; to: 0; duration: 1100; easing.type: Easing.OutQuint }
            NumberAnimation { id: pushOut; property: "x"; duration: 1100; easing.type: Easing.OutQuint }
            NumberAnimation { id: settle; property: "scale"; to: 1; duration: 1400; easing.type: Easing.OutQuint }
            onFinished: { var inc = slides.front ? a : b; kenOf(inc); }
            function kenOf(it) { ken.target = it; ken.from = 1; ken.restart(); }
        }
        // a slow drift in scale while a photo rests
        NumberAnimation { id: ken; property: "scale"; to: 1.04; duration: ph.interval * 1000; easing.type: Easing.InOutSine }
        NumberAnimation { id: kenA; target: a; property: "scale"; from: 1; to: 1.04; duration: ph.interval * 1000; easing.type: Easing.InOutSine }
        Timer { id: tick; interval: ph.interval * 1000; repeat: true; running: ph.showing && !ph.showPaused; onTriggered: slides.advance(1) }

        TapHandler { onTapped: showChrome.toggle() }
        DragHandler {
            target: null
            yAxis.enabled: false
            onActiveChanged: if (!active) { var dx = centroid.position.x - centroid.pressPosition.x; if (Math.abs(dx) > 60) slides.advance(dx < 0 ? 1 : -1); }
        }

        Item {
            id: showChrome
            anchors.fill: parent
            z: 10
            property bool shown: true
            opacity: shown ? 1 : 0
            visible: opacity > 0
            Behavior on opacity { NumberAnimation { duration: Theme.med } }
            function show() { shown = true; hide2.restart(); }
            function toggle() { shown = !shown; if (shown) hide2.restart(); }
            Timer { id: hide2; interval: 3500; onTriggered: showChrome.shown = false }
            Rectangle {
                anchors.horizontalCenter: parent.horizontalCenter
                anchors.bottom: parent.bottom
                anchors.bottomMargin: Theme.s6
                width: Math.min(parent.width - 32, bar.implicitWidth + 24)
                height: 60
                radius: 30
                color: Theme.ink
                border.width: 1
                border.color: Qt.rgba(244 / 255, 241 / 255, 235 / 255, 0.16)
                Flickable {
                    anchors.fill: parent
                    anchors.margins: 6
                    contentWidth: bar.implicitWidth
                    clip: true
                    boundsBehavior: Flickable.StopAtBounds
                    Row {
                        id: bar
                        spacing: Theme.s2
                        height: parent.height
                        MediaBtn { kind: "inkSolid"; icon: ph.showPaused ? "play" : "pause"; anchors.verticalCenter: parent.verticalCenter; onClicked: { ph.showPaused = !ph.showPaused; showChrome.show(); } }
                        MonoLabel { text: (ph.showAt + 1) + " / " + ph.showOrder.length; color: Theme.warm; anchors.verticalCenter: parent.verticalCenter; width: 64; horizontalAlignment: Text.AlignHCenter }
                        Repeater {
                            model: [3, 5, 10, 20]
                            Rectangle {
                                required property int modelData
                                readonly property bool on: ph.interval === modelData
                                width: 52; height: 36; radius: 18
                                anchors.verticalCenter: parent.verticalCenter
                                color: on ? Theme.warm : "transparent"
                                border.width: on ? 0 : 1
                                border.color: Qt.rgba(244 / 255, 241 / 255, 235 / 255, 0.2)
                                MonoLabel { anchors.centerIn: parent; text: modelData + " s"; color: parent.on ? Theme.ink : Theme.warm }
                                MouseArea { anchors.fill: parent; anchors.margins: -4; onClicked: { ph.interval = modelData; Native.save("photos.interval", String(modelData)); tick.restart(); showChrome.show(); } }
                            }
                        }
                        MediaBtn { kind: "ink"; small: true; icon: "shuffle"; active: ph.showShuffle; anchors.verticalCenter: parent.verticalCenter; onClicked: { ph.showShuffle = !ph.showShuffle; Native.save("photos.shuffle", ph.showShuffle ? "1" : ""); showChrome.show(); } }
                        MediaBtn { kind: "ink"; small: true; text: "Done"; anchors.verticalCenter: parent.verticalCenter; onClicked: ph.stopShow() }
                    }
                }
            }
        }
    }

    component SlideImage: Image {
        width: slides.width
        height: slides.height
        fillMode: Image.PreserveAspectFit
        sourceSize.width: 2048
        sourceSize.height: 2048
        asynchronous: true
        autoTransform: true
        smooth: true
        mipmap: true
        transformOrigin: Item.Center
    }
}
