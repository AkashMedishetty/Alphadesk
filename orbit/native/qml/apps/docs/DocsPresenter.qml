import QtQuick
import QtQuick.Layouts
import Orbit
import "../../js/docs.js" as D

// Presenter mode: the slide on night ink, tap / swipe to move, hold to point (the blue brand
// dot follows the finger), slide counter, clock and elapsed time; next slide and speaker notes
// beside it when the screen is wide enough. Hidden slides are skipped.
Rectangle {
    id: pr
    property var slides: []
    property real ratio: 16 / 9
    property int start: 0
    signal ended(int at)
    color: Theme.ink
    focus: true

    readonly property var order: { var o = []; for (var i = 0; i < slides.length; i++) if (!slides[i].hidden) o.push(i); return o.length ? o : [0]; }
    property int pos: 0
    readonly property int cur: order[pos]
    readonly property bool split: width >= 760 && width > height * 1.15
    readonly property bool stacked: !split && height > width * 1.1     // portrait: next + notes below
    readonly property color dim: Qt.rgba(Theme.warm.r, Theme.warm.g, Theme.warm.b, 0.55)
    property double startedAt: Date.now()
    property double now: Date.now()
    property bool laserLock: false
    property bool pointing: false
    property point laser: Qt.point(0, 0)
    property bool demoLaser: false
    Timer { running: pr.demoLaser; interval: 300; onTriggered: { pr.laser = Qt.point(stageBox.width * 0.3, stageBox.height * 0.72); pr.pointing = true; } }
    Timer { interval: 1000; running: true; repeat: true; onTriggered: pr.now = Date.now() }
    Component.onCompleted: { var p = order.indexOf(start); pos = p >= 0 ? p : 0; forceActiveFocus(); }

    function next() { if (pos < order.length - 1) pos++; }
    function prev() { if (pos > 0) pos--; }
    function elapsed() {
        var s = Math.floor((now - startedAt) / 1000);
        return D.pad2(Math.floor(s / 3600)) + ":" + D.pad2(Math.floor(s / 60) % 60) + ":" + D.pad2(s % 60);
    }
    Keys.onPressed: function (e) {
        if (e.key === Qt.Key_Right || e.key === Qt.Key_Space || e.key === Qt.Key_PageDown || e.key === Qt.Key_Down) { next(); e.accepted = true; }
        else if (e.key === Qt.Key_Left || e.key === Qt.Key_PageUp || e.key === Qt.Key_Up) { prev(); e.accepted = true; }
        else if (e.key === Qt.Key_Escape) { ended(cur); e.accepted = true; }
    }

    // ─── top line: counter · elapsed · clock · laser · end
    RowLayout {
        id: top
        x: 20
        width: parent.width - 40
        height: 60
        spacing: Theme.s3
        MonoLabel { text: "Slide " + (pr.pos + 1) + " / " + pr.order.length; color: Theme.warm; font.pixelSize: Theme.tXs }
        Item { Layout.fillWidth: true }
        MonoLabel { visible: pr.width >= 470; text: pr.elapsed(); color: pr.dim; font.pixelSize: Theme.tXs }
        Row {
            spacing: 6
            Dot { tone: "accent"; anchors.verticalCenter: parent.verticalCenter }
            MonoLabel { text: Qt.formatTime(new Date(pr.now), "h:mm"); color: Theme.warm; font.pixelSize: Theme.tSm; anchors.verticalCenter: parent.verticalCenter }
        }
        Rectangle {
            // laser toggle: a capsule holding a dot (on = blue)
            width: 92; height: 40; radius: 20
            color: pr.laserLock ? Theme.blue : "transparent"
            border.width: pr.laserLock ? 0 : 1
            border.color: pr.dim
            Row {
                anchors.centerIn: parent
                spacing: 7
                Rectangle { width: 8; height: 8; radius: 4; color: pr.laserLock ? Theme.warm : Theme.blue; anchors.verticalCenter: parent.verticalCenter }
                Txt { text: "Laser"; color: Theme.warm; font.pixelSize: Theme.tSm; font.weight: Font.Medium; anchors.verticalCenter: parent.verticalCenter }
            }
            MouseArea { anchors.fill: parent; anchors.margins: -4; onClicked: pr.laserLock = !pr.laserLock }
        }
        Btn { text: "End"; icon: "x"; small: true; onClicked: pr.ended(pr.cur) }
    }

    // ─── the slide
    Item {
        id: stageBox
        x: 20
        y: top.height
        width: pr.split ? pr.width * 0.66 - 30 : pr.width - 40
        height: pr.stacked ? Math.min(pr.height * 0.5, width / pr.ratio + 40) : pr.height - top.height - (pr.split ? 20 : 28)
        DocsSlide {
            id: stage
            anchors.centerIn: parent
            width: Math.min(parent.width, parent.height * pr.ratio)
            slide: pr.slides[pr.cur] || null
            ratio: pr.ratio
        }
        // navigation + laser
        MouseArea {
            id: touch
            anchors.fill: parent
            pressAndHoldInterval: 260
            property real sx: 0
            property real sy: 0
            onPressed: function (m) {
                sx = m.x; sy = m.y;
                if (pr.laserLock) { pr.pointing = true; pr.laser = Qt.point(m.x, m.y); }
            }
            onPressAndHold: function (m) { pr.pointing = true; pr.laser = Qt.point(m.x, m.y); }
            onPositionChanged: function (m) { if (pr.pointing) pr.laser = Qt.point(m.x, m.y); }
            onReleased: function (m) {
                if (pr.pointing) { pr.pointing = false; return; }
                var dx = m.x - sx;
                if (dx < -60) pr.next();
                else if (dx > 60) pr.prev();
                else if (Math.abs(dx) < 16 && Math.abs(m.y - sy) < 16) { if (m.x > width / 3) pr.next(); else pr.prev(); }
            }
            onCanceled: pr.pointing = false
        }
        // the laser: the brand's blue dot in a flat, translucent ring so it reads on any slide
        Item {
            id: dot
            width: 44; height: 44
            x: pr.laser.x - 22
            y: pr.laser.y - 22
            scale: pr.pointing ? 1 : 0
            visible: scale > 0.01
            Behavior on scale { NumberAnimation { duration: Theme.fast; easing.type: Easing.OutBack } }
            Rectangle { anchors.fill: parent; radius: 22; color: Qt.rgba(Theme.blue.r, Theme.blue.g, Theme.blue.b, 0.22) }
            Rectangle { anchors.centerIn: parent; width: 18; height: 18; radius: 9; color: Theme.blue; border.width: 2; border.color: Theme.warm }
        }
    }

    // ─── next slide + notes (wide screens)
    Column {
        visible: pr.split
        x: stageBox.x + stageBox.width + 24
        y: top.height + 8
        width: pr.width - x - 20
        spacing: Theme.s3
        MonoLabel { text: pr.pos < pr.order.length - 1 ? "Next" : "Last slide"; color: pr.dim }
        Item {
            width: parent.width
            height: width / pr.ratio
            DocsSlide {
                visible: pr.pos < pr.order.length - 1
                anchors.fill: parent
                slide: pr.pos < pr.order.length - 1 ? pr.slides[pr.order[pr.pos + 1]] : null
                ratio: pr.ratio
                thumb: true
                opacity: 0.92
            }
            Rectangle {
                visible: pr.pos >= pr.order.length - 1
                anchors.fill: parent
                radius: 8
                color: "transparent"
                border.width: 1
                border.color: pr.dim
                Txt { anchors.centerIn: parent; text: "End of show"; color: pr.dim; font.pixelSize: Theme.tSm }
            }
        }
        MonoLabel { text: "Notes"; color: pr.dim; topPadding: Theme.s3 }
        Flickable {
            width: parent.width
            height: pr.height - y - 40
            contentHeight: notes.height
            clip: true
            Txt {
                id: notes
                width: parent.width
                text: (pr.slides[pr.cur] || {}).notes || "No notes for this slide."
                color: (pr.slides[pr.cur] || {}).notes ? Theme.warm : pr.dim
                font.pixelSize: Theme.tMd
                lineHeight: 1.25
            }
        }
    }

    // ─── next slide + notes below the slide (portrait)
    Row {
        visible: pr.stacked
        x: 20
        y: stageBox.y + stageBox.height + Theme.s5
        width: pr.width - 40
        height: pr.height - y - 40
        spacing: Theme.s5
        Column {
            width: parent.width * 0.38
            spacing: Theme.s2
            MonoLabel { text: pr.pos < pr.order.length - 1 ? "Next" : "Last slide"; color: pr.dim }
            DocsSlide {
                visible: pr.pos < pr.order.length - 1
                width: parent.width
                slide: pr.pos < pr.order.length - 1 ? pr.slides[pr.order[pr.pos + 1]] : null
                ratio: pr.ratio
                thumb: true
            }
        }
        Column {
            width: parent.width * 0.62 - Theme.s5
            height: parent.height
            spacing: Theme.s2
            MonoLabel { text: "Notes"; color: pr.dim }
            Flickable {
                width: parent.width
                height: parent.height - 30
                contentHeight: pnotes.height
                clip: true
                Txt {
                    id: pnotes
                    width: parent.width
                    text: (pr.slides[pr.cur] || {}).notes || "No notes for this slide."
                    color: (pr.slides[pr.cur] || {}).notes ? Theme.warm : pr.dim
                    font.pixelSize: Theme.tMd
                    lineHeight: 1.25
                }
            }
        }
    }

    // progress: one dot per slide (small decks) along the bottom
    Row {
        visible: !pr.split && pr.order.length <= 30
        anchors.horizontalCenter: parent.horizontalCenter
        anchors.bottom: parent.bottom
        anchors.bottomMargin: 10
        spacing: 6
        Repeater {
            model: pr.order.length
            Rectangle {
                required property int index
                width: index === pr.pos ? 18 : 6; height: 6; radius: 3
                color: index === pr.pos ? Theme.blue : pr.dim
                Behavior on width { NumberAnimation { duration: Theme.med; easing.type: Easing.OutBack } }
            }
        }
    }
}
