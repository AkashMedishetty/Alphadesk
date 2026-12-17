import QtQuick
import QtQuick.Layouts
import Orbit
import "../js/derive.js" as D
import "../js/time.js" as T

// Lock screen. Warm ground, the PhE mark breathing, the time large and quiet, the next cue on the
// run of show, waiting notifications on the right. Swipe up: a dot pulls out of the home-bar
// capsule (goo), the screen lifts away. With a PIN set, a dot keypad.
Item {
    id: lk
    property bool askPin: false
    property string entered: ""
    property real drag: 0              // finger travel upward, px
    property bool leaving: false
    readonly property date nowD: new Date(Store.now)
    readonly property var needs: D.needsYou(Store.approvals, Store.inbox, Store.reminders, nowD)
    readonly property var latest: Store.notices.filter(function (n) { return !n.read; }).slice(0, 3)
    readonly property var next: {
        var tl = D.todayTimeline(Store.events, Store.runsheet, Store.reminders, nowD);
        for (var i = 0; i < tl.length; i++) if (!tl[i].done && Date.parse(tl[i].at) >= Store.now - 10 * 60000) return tl[i];
        return null;
    }
    onVisibleChanged: if (visible) { askPin = false; entered = ""; drag = 0; leaving = false; content.y = 0; content.opacity = 1; mark.play("breathe", false); }

    function release() {
        if (drag > 120) {
            if (Sys.pin) { askPin = true; drag = 0; return; }
            leaving = true;
            liftAway.restart();
        } else snapBack.restart();
    }
    function digit(d) {
        if (entered.length >= 8) return;
        entered += d;
        if (entered.length >= Sys.pin.length) {
            if (entered === Sys.pin) { entered = ""; askPin = false; leaving = true; liftAway.restart(); }
            else { shake.restart(); entered = ""; }
        }
    }

    Rectangle { anchors.fill: parent; color: Theme.bg }

    Item {
        id: content
        width: parent.width
        height: parent.height
        visible: !lk.askPin
        transform: Translate { y: -lk.drag * 0.6 }
        opacity: 1 - Math.min(0.9, lk.drag / 420)

        // ── left: mark, date, time, next cue ──
        Column {
            id: dayCol
            x: Sys.portrait ? 48 : 64
            y: Sys.portrait ? 72 : 64
            spacing: 0
            PheMark { id: mark; width: 112; Component.onCompleted: play("breathe", false) }
            Item { width: 1; height: 30 }
            MonoLabel { text: T.fmtLongDate(lk.nowD); color: Theme.text2; font.pixelSize: 12 }
            Row {
                spacing: 10
                Txt { id: clk; text: T.fmtClock(lk.nowD); font.pixelSize: 136; font.weight: Font.Medium; font.letterSpacing: -7; color: Theme.text }
                MonoLabel { text: T.fmtAmPm(lk.nowD); color: Theme.text3; font.pixelSize: 15; anchors.baseline: clk.baseline }
            }
            Item { width: 1; height: 8 }
            Txt { visible: !!lk.next; text: "Next on the run of show →"; color: Theme.text2; font.pixelSize: Theme.tSm + 1 }
            Item { width: 1; height: 6 }
            Row {
                visible: !!lk.next
                spacing: 14
                MonoLabel { text: lk.next ? T.fmtTime(lk.next.at) : ""; color: Theme.accent; font.pixelSize: 13; anchors.verticalCenter: parent.verticalCenter }
                Txt { text: lk.next ? lk.next.title : ""; font.pixelSize: Theme.tMd; font.weight: Font.Medium; lines: 1; width: 380 }
            }
            Item { width: 1; height: 22 }
            Row {
                spacing: 8
                visible: !!Store.token
                Repeater {
                    model: [
                        { n: lk.needs.approvals, label: lk.needs.approvals === 1 ? "approval" : "approvals" },
                        { n: lk.needs.urgent, label: "urgent" },
                        { n: lk.needs.due, label: "due soon" }
                    ]
                    Rectangle {
                        required property var modelData
                        visible: modelData.n > 0
                        height: 34; radius: 17
                        width: pr.implicitWidth + 28
                        color: Theme.surface
                        border.width: 1; border.color: Theme.line
                        Row {
                            id: pr
                            anchors.centerIn: parent
                            spacing: 8
                            Dot { tone: "accent"; anchors.verticalCenter: parent.verticalCenter }
                            Txt { text: modelData.n + " " + modelData.label; font.pixelSize: Theme.tSm + 1; font.weight: Font.Medium; anchors.verticalCenter: parent.verticalCenter }
                        }
                    }
                }
            }
        }

        // ── right: waiting notifications ──
        Column {
            id: noteCol
            x: Sys.portrait ? 48 : parent.width - width - 56
            y: Sys.portrait ? dayCol.y + dayCol.height + 36 : 100
            width: Sys.portrait ? parent.width - 96 : 340
            spacing: 10
            Item { width: parent.width; height: npCard.height; visible: npCard.visible }   // room for "Now playing" (drawn above the swipe area)
            Repeater {
                model: lk.latest
                Card {
                    required property var modelData
                    required property int index
                    width: parent.width
                    height: nc.implicitHeight + 28
                    opacity: 0
                    Component.onCompleted: appear.start()
                    NumberAnimation on opacity { id: appear; running: false; to: 1; duration: 360; easing.type: Easing.OutQuint }
                    RowLayout {
                        id: nc
                        x: 16; y: 14
                        width: parent.width - 32
                        spacing: 12
                        Dot { Layout.alignment: Qt.AlignTop; Layout.topMargin: 6; tone: "accent" }
                        Column {
                            Layout.fillWidth: true
                            spacing: 3
                            Txt { width: parent.width; text: modelData.title; lines: 2; font.pixelSize: Theme.tSm + 1; font.weight: Font.Medium }
                            Txt { visible: !!modelData.body; width: parent.width; text: modelData.body || ""; lines: 1; color: Theme.text2; font.pixelSize: Theme.tXs + 1 }
                        }
                        MonoLabel { Layout.alignment: Qt.AlignTop; text: T.relative(modelData.createdAt, Store.now) }
                    }
                }
            }
        }
    }

    // ── home bar: a capsule; pulling up draws a dot out of it (goo) ──
    Item {
        id: bar
        visible: !lk.askPin
        anchors.horizontalCenter: parent.horizontalCenter
        anchors.bottom: parent.bottom
        width: 240
        height: 220
        readonly property real cx: width / 2
        readonly property real by: height - 22
        readonly property real pull: Math.min(lk.drag, 150)
        Goo {
            anchors.fill: parent
            color: Theme.strong
            smooth: Math.min(26, bar.pull * 0.4)
            shapes: [
                { x1: bar.cx - 30, y1: bar.by, x2: bar.cx + 30, y2: bar.by, r: 6 },
                { x1: bar.cx, y1: bar.by - bar.pull * 0.9, x2: bar.cx, y2: bar.by - bar.pull * 0.9, r: 6 + bar.pull * 0.02 }
            ]
        }
        Rectangle { // the spark inside the dot
            x: bar.cx - 3; y: bar.by - bar.pull * 0.9 - 3
            width: 6; height: 6; radius: 3; color: Theme.accent
        }
        MonoLabel { anchors.horizontalCenter: parent.horizontalCenter; y: bar.by - 34; text: "Swipe up to open"; opacity: lk.drag > 10 ? 0 : 0.9; Behavior on opacity { NumberAnimation { duration: Theme.fast } } }
    }

    MouseArea {
        visible: !lk.askPin
        anchors.fill: parent
        property real y0: 0
        onPressed: function (e) { y0 = e.y; snapBack.stop(); }
        onPositionChanged: function (e) { if (!lk.leaving) lk.drag = Math.max(0, y0 - e.y); }
        onReleased: lk.release()
        onClicked: if (Sys.night) Sys.wake()
    }
    // "Now playing" sits over the swipe area so its buttons take taps
    NowPlayingCard {
        id: npCard
        visible: Media.active && !lk.askPin
        x: noteCol.x
        y: noteCol.y - lk.drag * 0.6
        width: noteCol.width
        opacity: content.opacity
    }
    NumberAnimation { id: snapBack; target: lk; property: "drag"; to: 0; duration: Theme.slow; easing.type: Easing.OutBack }
    SequentialAnimation {
        id: liftAway
        NumberAnimation { target: lk; property: "drag"; to: lk.height * 1.1; duration: 360; easing.type: Easing.OutQuint }
        ScriptAction { script: { Sys.unlock(); lk.drag = 0; lk.leaving = false; } }
    }

    // ── PIN: dots fill as you type; a wrong PIN shakes them ──
    Column {
        visible: lk.askPin
        anchors.centerIn: parent
        spacing: 26
        PheMark { width: 84; anchors.horizontalCenter: parent.horizontalCenter }
        Row {
            id: dots
            anchors.horizontalCenter: parent.horizontalCenter
            spacing: 16
            Repeater {
                model: Math.max(4, Sys.pin.length)
                Rectangle {
                    required property int index
                    readonly property bool on: index < lk.entered.length
                    width: 14; height: 14; radius: 7
                    color: on ? Theme.accent : "transparent"
                    border.width: on ? 0 : 2
                    border.color: Theme.line2
                    scale: on ? 1 : 0.85
                    Behavior on scale { NumberAnimation { duration: Theme.med; easing.type: Easing.OutBack; easing.overshoot: 2.5 } }
                }
            }
            SequentialAnimation on x { id: shake; running: false; NumberAnimation { to: -14; duration: 45 } NumberAnimation { to: 12; duration: 70 } NumberAnimation { to: -6; duration: 60 } NumberAnimation { to: 0; duration: 60 } }
        }
        Grid {
            anchors.horizontalCenter: parent.horizontalCenter
            columns: 3
            columnSpacing: 22
            rowSpacing: 14
            Repeater {
                model: ["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "⌫"]
                Rectangle {
                    required property string modelData
                    width: 68; height: 68; radius: 34
                    visible: modelData !== ""
                    color: kp.pressed ? Theme.surface3 : Theme.surface
                    border.width: 1; border.color: Theme.line
                    Txt { anchors.centerIn: parent; text: modelData; font.pixelSize: modelData === "⌫" ? 20 : 26; font.weight: Font.Medium }
                    MouseArea { id: kp; anchors.fill: parent; onClicked: modelData === "⌫" ? lk.entered = lk.entered.slice(0, -1) : lk.digit(modelData) }
                }
            }
        }
        Txt { anchors.horizontalCenter: parent.horizontalCenter; text: "Cancel"; color: Theme.text2; MouseArea { anchors.fill: parent; anchors.margins: -12; onClicked: { lk.askPin = false; lk.entered = ""; } } }
    }
}
