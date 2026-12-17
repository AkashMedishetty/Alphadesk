import QtQuick
import QtQuick.Layouts
import Orbit
import "../js/time.js" as T

// Clock: big local time, world clocks, timer (presets + custom), stopwatch.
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

    Row {
        id: tabs
        x: 32; y: 22
        spacing: 8
        Repeater { model: [["clock", "Clock"], ["timer", "Timer"], ["stopwatch", "Stopwatch"]]; Chip { required property var modelData; text: modelData[1]; checked: ck.tab === modelData[0]; onClicked: ck.tab = modelData[0] } }
    }

    // clock
    Item {
        visible: ck.tab === "clock"
        anchors.top: tabs.bottom
        anchors.bottom: parent.bottom
        width: parent.width
        Column {
            x: 32; y: 30
            Txt { text: T.fmtClock(ck.now) + ":" + Qt.formatTime(new Date(ck.now), "ss"); font.pixelSize: 96; font.weight: Font.Light; font.letterSpacing: -3 }
            Txt { text: T.fmtLongDate(ck.now) + " · " + Native.timeZone; color: Theme.text2; font.pixelSize: Theme.tMd }
        }
        Grid {
            x: parent.width * 0.52; y: 30
            columns: 2
            spacing: 12
            Repeater {
                model: ck.zones
                Card {
                    required property var modelData
                    width: (ck.width * 0.48 - 44) / 2
                    height: 76
                    Column {
                        x: 16; anchors.verticalCenter: parent.verticalCenter
                        Txt { text: modelData[0]; color: Theme.text2; font.pixelSize: Theme.tSm }
                        Txt { text: T.fmtTime(ck.zoneTime(modelData[1])); font.pixelSize: Theme.tXl; font.weight: Font.DemiBold }
                    }
                }
            }
        }
    }

    // timer
    Column {
        visible: ck.tab === "timer"
        anchors.top: tabs.bottom
        anchors.topMargin: 30
        anchors.horizontalCenter: parent.horizontalCenter
        spacing: 22
        Txt { anchors.horizontalCenter: parent.horizontalCenter; text: T.countdown(ck.remaining); font.pixelSize: 110; font.weight: Font.Light; color: ck.timerRunning && ck.remaining < 60000 ? Theme.warn : Theme.text }
        Row {
            anchors.horizontalCenter: parent.horizontalCenter
            spacing: 10
            Repeater {
                model: [1, 5, 10, 15, 30, 45, 60]
                Chip { required property var modelData; text: modelData + " min"; onClicked: { ck.timerRunning = false; ck.timerLeft = modelData * 60000; } }
            }
        }
        Row {
            anchors.horizontalCenter: parent.horizontalCenter
            spacing: 12
            Btn { kind: "primary"; icon: ck.timerRunning ? "stop" : "play"; text: ck.timerRunning ? "Pause" : "Start"; enabled: ck.remaining > 0
                  onClicked: { if (ck.timerRunning) { ck.timerLeft = ck.remaining; ck.timerRunning = false; } else { ck.timerEnd = Date.now() + ck.timerLeft; ck.timerRunning = true; } } }
            Btn { text: "+1 min"; onClicked: { if (ck.timerRunning) ck.timerEnd += 60000; else ck.timerLeft += 60000; } }
            Btn { kind: "ghost"; text: "Reset"; onClicked: { ck.timerRunning = false; ck.timerLeft = 0; } }
        }
    }

    // stopwatch
    Column {
        visible: ck.tab === "stopwatch"
        anchors.top: tabs.bottom
        anchors.topMargin: 30
        anchors.horizontalCenter: parent.horizontalCenter
        spacing: 22
        Txt { anchors.horizontalCenter: parent.horizontalCenter; text: ck.fmtSw(ck.swElapsed); font.pixelSize: 96; font.weight: Font.Light }
        Row {
            anchors.horizontalCenter: parent.horizontalCenter
            spacing: 12
            Btn { kind: "primary"; icon: ck.swRunning ? "stop" : "play"; text: ck.swRunning ? "Stop" : "Start"
                  onClicked: { if (ck.swRunning) { ck.swAcc += Date.now() - ck.swStart; ck.swRunning = false; } else { ck.swStart = Date.now(); ck.swRunning = true; } } }
            Btn { text: "Lap"; enabled: ck.swRunning; onClicked: ck.laps = [ck.swElapsed].concat(ck.laps).slice(0, 20) }
            Btn { kind: "ghost"; text: "Reset"; onClicked: { ck.swRunning = false; ck.swAcc = 0; ck.laps = []; } }
        }
        Column {
            anchors.horizontalCenter: parent.horizontalCenter
            Repeater { model: ck.laps.slice(0, 5); Txt { required property var modelData; required property int index; text: "Lap " + (ck.laps.length - index) + "   " + ck.fmtSw(modelData); color: Theme.text2 } }
        }
    }
}
