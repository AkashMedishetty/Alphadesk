import QtQuick
import QtQuick.Layouts
import Orbit
import "../js/time.js" as T

// Clock: big local time, world clocks (beside it when wide, below it when narrow), a timer with
// presets drawn as a monoline that the dot runs down, and a stopwatch with laps.
Item {
    id: ck
    function back() { return false; }
    property double now: Date.now()
    Timer { interval: 200; running: ck.visible || ck.timerRunning || ck.swRunning; repeat: true; onTriggered: ck.now = Date.now() }
    property string tab: "clock"
    readonly property var zones: [["London", "Europe/London"], ["Dubai", "Asia/Dubai"], ["Singapore", "Asia/Singapore"], ["New York", "America/New_York"], ["San Francisco", "America/Los_Angeles"], ["Sydney", "Australia/Sydney"]]
    // timer
    property double timerEnd: 0
    property double timerLeft: 0
    property double timerTotal: 0
    property bool timerRunning: false
    readonly property double remaining: timerRunning ? Math.max(0, timerEnd - now) : timerLeft
    onRemainingChanged: if (timerRunning && remaining <= 0) { timerRunning = false; timerLeft = 0; Store.toast("urgent", "Timer done", undefined, 0); }
    // stopwatch
    property double swStart: 0
    property double swAcc: 0
    property bool swRunning: false
    property var laps: []
    readonly property double swElapsed: swAcc + (swRunning ? now - swStart : 0)
    function fmtSw(ms) { var cs = Math.floor(ms / 10) % 100; return T.countdown(ms) + "." + (cs < 10 ? "0" : "") + cs; }
    function zoneTime(z) { var off = Native.zoneOffset(z); var d = new Date(ck.now + (off - (-new Date(ck.now).getTimezoneOffset())) * 60000); return d; }

    readonly property bool wide: width >= 760 && width > height
    readonly property int pad: width >= 640 ? 32 : 20
    // the big numerals scale with the pane
    readonly property int bigSize: Math.max(56, Math.min(120, width / (wide ? 8 : 5.6)))

    Row {
        id: tabs
        x: ck.pad; y: 20
        spacing: 8
        Repeater { model: [["clock", "Clock"], ["timer", "Timer"], ["stopwatch", "Stopwatch"]]; Chip { required property var modelData; text: modelData[1]; checked: ck.tab === modelData[0]; onClicked: ck.tab = modelData[0] } }
    }

    // clock
    Flickable {
        visible: ck.tab === "clock"
        anchors.top: tabs.bottom
        anchors.bottom: parent.bottom
        width: parent.width
        clip: true
        contentHeight: clockGrid.implicitHeight + 60
        boundsBehavior: Flickable.StopAtBounds
        Grid {
            id: clockGrid
            x: ck.pad; y: ck.wide ? 40 : 28
            width: ck.width - 2 * ck.pad
            columns: ck.wide ? 2 : 1
            columnSpacing: 40
            rowSpacing: 32
            Column {
                id: big
                width: ck.wide ? clockGrid.width * 0.5 - 20 : clockGrid.width
                spacing: 10
                MonoLabel { text: T.fmtLongDate(ck.now) + " · " + Native.timeZone; color: Theme.text2 }
                Row {
                    spacing: 10
                    Txt { id: hm; text: T.fmtClock(ck.now); font.pixelSize: ck.bigSize; font.weight: Font.Medium; font.letterSpacing: -ck.bigSize * 0.05; lineHeight: 0.9 }
                    MonoLabel { text: ":" + Qt.formatTime(new Date(ck.now), "ss") + " " + T.fmtAmPm(ck.now); font.pixelSize: 15; anchors.baseline: hm.baseline }
                }
                // seconds as a monoline with the dot running along it
                Item {
                    width: Math.min(parent.width, 360)
                    height: 12
                    readonly property real f: (new Date(ck.now).getSeconds() + (ck.now % 1000) / 1000) / 60
                    Rectangle { y: 4; width: parent.width; height: 4; radius: 2; color: Theme.surface3 }
                    Rectangle { y: 4; width: Math.max(4, parent.width * parent.f); height: 4; radius: 2; color: Theme.strong }
                    Rectangle { x: parent.width * parent.f - 6; y: 0; width: 12; height: 12; radius: 6; color: Theme.accent }
                }
            }
            Grid {
                id: zonesGrid
                width: ck.wide ? clockGrid.width * 0.5 - 20 : clockGrid.width
                columns: width >= 560 ? 3 : 2
                spacing: 10
                Repeater {
                    model: ck.zones
                    Card {
                        required property var modelData
                        width: (zonesGrid.width - (zonesGrid.columns - 1) * 10) / zonesGrid.columns
                        height: 84
                        readonly property date zt: ck.zoneTime(modelData[1])
                        Column {
                            x: 18; anchors.verticalCenter: parent.verticalCenter
                            spacing: 5
                            MonoLabel { text: modelData[0] }
                            Row {
                                spacing: 6
                                Txt { id: zt; text: T.fmtClock(parent.parent.parent.zt); font.pixelSize: Theme.tXl; font.weight: Font.Medium; font.letterSpacing: -0.6 }
                                MonoLabel { text: T.fmtAmPm(parent.parent.parent.zt); anchors.baseline: zt.baseline }
                            }
                        }
                    }
                }
            }
        }
    }

    // timer
    Column {
        visible: ck.tab === "timer"
        anchors.top: tabs.bottom
        anchors.topMargin: ck.height > 520 ? 44 : 20
        x: ck.pad
        width: ck.width - 2 * ck.pad
        spacing: 22
        Txt {
            anchors.horizontalCenter: parent.horizontalCenter
            text: T.countdown(ck.remaining)
            font.pixelSize: ck.bigSize; font.weight: Font.Medium; font.letterSpacing: -ck.bigSize * 0.04
            color: ck.timerRunning && ck.remaining < 60000 ? Theme.warn : Theme.text
        }
        // what's left as a monoline; the dot runs down it
        Item {
            visible: ck.timerTotal > 0
            anchors.horizontalCenter: parent.horizontalCenter
            width: Math.min(parent.width, 420)
            height: 14
            readonly property real f: ck.timerTotal > 0 ? Math.max(0, Math.min(1, ck.remaining / ck.timerTotal)) : 0
            Rectangle { y: 5; width: parent.width; height: 4; radius: 2; color: Theme.surface3 }
            Rectangle { y: 5; width: Math.max(4, parent.width * parent.f); height: 4; radius: 2; color: Theme.strong }
            Rectangle { x: parent.width * parent.f - 7; y: 0; width: 14; height: 14; radius: 7; color: Theme.accent; Behavior on x { NumberAnimation { duration: 200 } } }
        }
        Flow {
            width: Math.min(parent.width, 660)
            anchors.horizontalCenter: parent.horizontalCenter
            spacing: 8
            Repeater {
                model: [1, 5, 10, 15, 30, 45, 60]
                Chip { required property var modelData; text: modelData + " min"; checked: !ck.timerRunning && ck.timerLeft === modelData * 60000; onClicked: { ck.timerRunning = false; ck.timerLeft = modelData * 60000; ck.timerTotal = ck.timerLeft; } }
            }
        }
        Row {
            anchors.horizontalCenter: parent.horizontalCenter
            spacing: 10
            Btn { kind: "primary"; icon: ck.timerRunning ? "stop" : "play"; text: ck.timerRunning ? "Pause" : "Start"; enabled: ck.remaining > 0
                  onClicked: { if (ck.timerRunning) { ck.timerLeft = ck.remaining; ck.timerRunning = false; } else { if (!ck.timerTotal) ck.timerTotal = ck.timerLeft; ck.timerEnd = Date.now() + ck.timerLeft; ck.timerRunning = true; } } }
            Btn { text: "+1 min"; onClicked: { if (ck.timerRunning) ck.timerEnd += 60000; else ck.timerLeft += 60000; ck.timerTotal += 60000; } }
            Btn { kind: "ghost"; text: "Reset"; onClicked: { ck.timerRunning = false; ck.timerLeft = 0; ck.timerTotal = 0; } }
        }
    }

    // stopwatch
    Column {
        visible: ck.tab === "stopwatch"
        anchors.top: tabs.bottom
        anchors.topMargin: ck.height > 520 ? 44 : 20
        x: ck.pad
        width: ck.width - 2 * ck.pad
        spacing: 22
        Txt { anchors.horizontalCenter: parent.horizontalCenter; text: ck.fmtSw(ck.swElapsed); font.pixelSize: Math.min(ck.bigSize, ck.width / 7); font.weight: Font.Medium; font.letterSpacing: -2 }
        Row {
            anchors.horizontalCenter: parent.horizontalCenter
            spacing: 10
            Btn { kind: "primary"; icon: ck.swRunning ? "stop" : "play"; text: ck.swRunning ? "Stop" : "Start"
                  onClicked: { if (ck.swRunning) { ck.swAcc += Date.now() - ck.swStart; ck.swRunning = false; } else { ck.swStart = Date.now(); ck.swRunning = true; } } }
            Btn { text: "Lap"; enabled: ck.swRunning; onClicked: ck.laps = [ck.swElapsed].concat(ck.laps).slice(0, 20) }
            Btn { kind: "ghost"; text: "Reset"; onClicked: { ck.swRunning = false; ck.swAcc = 0; ck.laps = []; } }
        }
        Card {
            visible: ck.laps.length > 0
            anchors.horizontalCenter: parent.horizontalCenter
            width: Math.min(parent.width, 420)
            implicitHeight: lapCol.implicitHeight
            Column {
                id: lapCol
                width: parent.width
                Repeater {
                    model: ck.laps.slice(0, 5)
                    Row1 {
                        required property var modelData
                        required property int index
                        last: index === Math.min(5, ck.laps.length) - 1
                        tappable: false
                        minH: 44
                        MonoLabel { Layout.fillWidth: true; text: "Lap " + (ck.laps.length - index) }
                        Txt { text: ck.fmtSw(modelData); font.family: Theme.mono; font.pixelSize: Theme.tBase }
                    }
                }
            }
        }
    }
}
