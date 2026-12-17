import QtQuick
import Orbit
import "../js/derive.js" as D
import "../js/time.js" as T

// Lock screen: big clock, what's waiting, swipe up to unlock (PIN pad when a PIN is set).
Item {
    id: lk
    property bool askPin: false
    property string entered: ""
    readonly property date nowD: new Date(Store.now)
    readonly property var needs: D.needsYou(Store.approvals, Store.inbox, Store.reminders, nowD)
    readonly property var latest: Store.notices.filter(function (n) { return !n.read; }).slice(0, 3)
    onVisibleChanged: { askPin = false; entered = ""; content.y = 0; }

    function tryUnlock() {
        if (!Sys.pin) { Sys.unlock(); return; }
        askPin = true;
    }
    function digit(d) {
        if (entered.length >= 8) return;
        entered += d;
        if (entered.length >= Sys.pin.length) {
            if (entered === Sys.pin) { Sys.unlock(); entered = ""; askPin = false; }
            else { shake.restart(); entered = ""; }
        }
    }

    Wallpaper { anchors.fill: parent; dim: 0.25 }

    Item {
        id: content
        width: parent.width
        height: parent.height
        visible: !lk.askPin
        opacity: 1 - Math.min(1, -y / 220)
        Column {
            anchors.horizontalCenter: parent.horizontalCenter
            y: parent.height * 0.13
            spacing: 2
            Txt { anchors.horizontalCenter: parent.horizontalCenter; text: T.fmtLongDate(lk.nowD); color: "#c9cfdb"; font.pixelSize: Theme.tLg }
            Row {
                anchors.horizontalCenter: parent.horizontalCenter
                spacing: 8
                Txt { id: clk; text: T.fmtClock(lk.nowD); color: "#ffffff"; font.pixelSize: 120; font.weight: Font.Light; font.letterSpacing: -5 }
                Txt { text: T.fmtAmPm(lk.nowD); color: "#9aa3b2"; font.pixelSize: 28; anchors.baseline: clk.baseline }
            }
            Item { width: 1; height: 12 }
            Row {
                anchors.horizontalCenter: parent.horizontalCenter
                spacing: 10
                visible: !!Store.token
                Repeater {
                    model: [
                        { n: lk.needs.approvals, label: "to approve", icon: "approvals" },
                        { n: lk.needs.urgent, label: "urgent", icon: "inbox" },
                        { n: lk.needs.due, label: "due soon", icon: "bell" }
                    ]
                    Glass {
                        required property var modelData
                        visible: modelData.n > 0
                        width: lr.implicitWidth + 28
                        height: 40
                        radius: 20
                        Row {
                            id: lr
                            anchors.centerIn: parent
                            spacing: 8
                            Icon { name: modelData.icon; size: 16; color: "#ffffff"; anchors.verticalCenter: parent.verticalCenter }
                            Txt { text: modelData.n + " " + modelData.label; color: "#ffffff"; font.pixelSize: Theme.tSm; anchors.verticalCenter: parent.verticalCenter }
                        }
                    }
                }
            }
            Item { width: 1; height: 12 }
            Column {
                anchors.horizontalCenter: parent.horizontalCenter
                spacing: 8
                Repeater {
                    model: lk.latest
                    Glass {
                        required property var modelData
                        width: 460
                        height: 54
                        Column {
                            x: 16
                            anchors.verticalCenter: parent.verticalCenter
                            width: parent.width - 32
                            Txt { width: parent.width; text: modelData.title; lines: 1; color: "#ffffff"; font.weight: Font.Medium; font.pixelSize: Theme.tSm }
                            Txt { width: parent.width; text: modelData.body || T.relative(modelData.createdAt, Store.now); lines: 1; color: "#aab2c0"; font.pixelSize: Theme.tXs }
                        }
                    }
                }
            }
        }
        // Jarvis from the lock screen (approvals still need an unlock)
        Item {
            visible: false
            anchors.left: parent.left
            anchors.bottom: parent.bottom
            anchors.margins: 22
            width: 64; height: 64
            z: 3
            ArcReactor { size: 64; anchors.centerIn: parent }
            MouseArea { anchors.fill: parent; onClicked: Sys.assistant = true }
        }
        Column {
            anchors.horizontalCenter: parent.horizontalCenter
            anchors.bottom: parent.bottom
            anchors.bottomMargin: 18
            spacing: 8
            Icon { anchors.horizontalCenter: parent.horizontalCenter; name: "down"; rotation: 180; size: 18; color: "#c9cfdb" }
            Txt { text: "Swipe up to unlock"; color: "#c9cfdb"; font.pixelSize: Theme.tSm }
        }
        MouseArea {
            anchors.fill: parent
            property real y0: 0
            onPressed: function (e) { y0 = e.y; }
            onPositionChanged: function (e) { content.y = Math.min(0, e.y - y0); }
            onReleased: function (e) {
                var dy = e.y - y0;
                content.y = 0;
                if (dy < -110) lk.tryUnlock();
            }
            onClicked: if (Sys.night) Sys.wake()
        }
    }

    // PIN pad
    Column {
        id: pad
        visible: lk.askPin
        anchors.centerIn: parent
        spacing: 18
        Txt { anchors.horizontalCenter: parent.horizontalCenter; text: "Enter PIN"; color: "#ffffff"; font.pixelSize: Theme.tLg }
        Row {
            id: dots
            anchors.horizontalCenter: parent.horizontalCenter
            spacing: 14
            Repeater { model: Math.max(4, Sys.pin.length); Rectangle { required property int index; width: 14; height: 14; radius: 7; color: index < lk.entered.length ? "#ffffff" : "transparent"; border.width: 1.5; border.color: "#ffffff" } }
            SequentialAnimation on x { id: shake; running: false; NumberAnimation { to: -12; duration: 50 } NumberAnimation { to: 12; duration: 70 } NumberAnimation { to: 0; duration: 50 } }
        }
        Grid {
            anchors.horizontalCenter: parent.horizontalCenter
            columns: 3
            spacing: 14
            Repeater {
                model: ["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "⌫"]
                Rectangle {
                    required property string modelData
                    width: 72; height: 72; radius: 36
                    visible: modelData !== ""
                    color: Qt.rgba(1, 1, 1, 0.1)
                    Txt { anchors.centerIn: parent; text: modelData; color: "#ffffff"; font.pixelSize: 26 }
                    MouseArea {
                        anchors.fill: parent
                        onPressedChanged: parent.color = pressed ? Qt.rgba(1, 1, 1, 0.25) : Qt.rgba(1, 1, 1, 0.1)
                        onClicked: modelData === "⌫" ? lk.entered = lk.entered.slice(0, -1) : lk.digit(modelData)
                    }
                }
            }
        }
        Txt { anchors.horizontalCenter: parent.horizontalCenter; text: "Cancel"; color: "#c9cfdb"; MouseArea { anchors.fill: parent; anchors.margins: -12; onClicked: { lk.askPin = false; lk.entered = ""; } } }
    }
}
