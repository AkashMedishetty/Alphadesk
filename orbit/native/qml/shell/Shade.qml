import QtQuick
import QtQuick.Layouts
import Orbit
import "../js/time.js" as T

// Control centre: drops from the top and settles (the brand's drop). Left: brand toggles,
// line-and-dot sliders, scenes and power. Right: notifications. Swipe up or tap outside to close.
Item {
    id: sh
    visible: Sys.shade || panel.y > -panel.height - 8
    Rectangle {
        anchors.fill: parent
        color: Theme.overlay
        opacity: Sys.shade ? 1 : 0
        Behavior on opacity { NumberAnimation { duration: Theme.med } }
        MouseArea { anchors.fill: parent; onClicked: Sys.shade = false }
    }
    Rectangle {
        id: panel
        width: parent.width
        height: Sys.portrait ? parent.height - 40 : Math.min(parent.height - 20, 560)
        y: Sys.shade ? 0 : -height - 10
        Behavior on y { NumberAnimation { duration: Theme.slow; easing.type: Easing.OutBack; easing.overshoot: 0.7 } }
        color: Theme.bg2
        radius: Theme.rXl
        Rectangle { width: parent.width; height: Theme.rXl; color: parent.color }
        Rectangle { anchors.bottom: parent.bottom; width: parent.width; height: 1; color: Theme.line; visible: false }
        MouseArea { anchors.fill: parent }

        Grid {
            x: Sys.portrait ? 28 : 40; y: 26
            width: parent.width - 2 * x
            height: parent.height - 70
            columns: Sys.portrait ? 1 : 2
            columnSpacing: 32
            rowSpacing: 22

            // ── controls ──
            Column {
                id: ctl
                width: Sys.portrait ? parent.width : 400
                spacing: 14
                Row {
                    spacing: 12
                    Txt { id: tm; text: T.fmtClock(Store.now); font.pixelSize: 40; font.weight: Font.Medium; font.letterSpacing: -1.6 }
                    MonoLabel { text: T.fmtAmPm(Store.now) + " · " + T.fmtLongDate(Store.now); anchors.baseline: tm.baseline; color: Theme.text2 }
                }
                Card {
                    width: parent.width
                    height: toggles.implicitHeight + 12
                    Column {
                        id: toggles
                        y: 6
                        width: parent.width
                        Repeater {
                            model: [
                                { k: "wifi", label: "Wi-Fi", sub: Sys.wifiOn ? (Sys.ssid || "On") : "Off", on: Sys.wifiOn },
                                { k: "dnd", label: "Do not disturb", sub: Sys.dnd ? "Only urgent alerts" : "Off", on: Sys.dnd },
                                { k: "dark", label: "Night ink", sub: Theme.dark ? "Dark" : "Day", on: Theme.dark }
                            ]
                            Row1 {
                                required property var modelData
                                required property int index
                                last: index === 2
                                minH: 52
                                tappable: false
                                Column {
                                    Layout.fillWidth: true
                                    Txt { text: modelData.label; font.pixelSize: Theme.tBase; font.weight: Font.Medium }
                                    MonoLabel { text: modelData.sub }
                                }
                                Toggle {
                                    checked: modelData.on
                                    onToggled: function (on) {
                                        switch (modelData.k) {
                                        case "wifi": Store.device("POST", "/wifi/radio", { on: on }).then(function () { Sys.refresh(); }, function (e) { Store.toast("urgent", e.message); }); break;
                                        case "dnd": Sys.dnd = on; break;
                                        case "dark": Store.setTheme(on ? "dark" : "light"); break;
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
                Card {
                    width: parent.width
                    height: 112
                    Column {
                        x: 20; y: 18
                        width: parent.width - 40
                        spacing: 16
                        RowLayout {
                            width: parent.width
                            spacing: 14
                            Icon { name: "sun"; size: 18; color: Theme.text2 }
                            LineSlider { Layout.fillWidth: true; value: (Sys.brightness - 3) / 97; onMoved: function (v) { Sys.setBrightness(3 + v * 97); } }
                            MonoLabel { Layout.preferredWidth: 34; text: Sys.brightness + "%"; horizontalAlignment: Text.AlignRight }
                        }
                        RowLayout {
                            width: parent.width
                            spacing: 14
                            Icon { name: "bell"; size: 18; color: Theme.text2 }
                            LineSlider { Layout.fillWidth: true; value: Sys.volume / 100; onMoved: function (v) { Sys.volume = Math.round(v * 100); Store.device("POST", "/volume", { percent: Sys.volume }).then(null, function () {}); } }
                            MonoLabel { Layout.preferredWidth: 34; text: Sys.volume + "%"; horizontalAlignment: Text.AlignRight }
                        }
                    }
                }
                Flickable {
                    width: parent.width
                    height: 34
                    contentWidth: scRow.implicitWidth
                    clip: true
                    boundsBehavior: Flickable.StopAtBounds
                    Row {
                        id: scRow
                        spacing: 8
                        Repeater {
                            model: Sys.scenes
                            Chip { required property var modelData; text: modelData.name; implicitHeight: 34; checked: Sys.scene === modelData.id; onClicked: Sys.setScene(modelData.id) }
                        }
                    }
                }
                Row {
                    spacing: 8
                    MonoLabel { text: "Screen"; anchors.verticalCenter: parent.verticalCenter; width: 58 }
                    Repeater {
                        model: [["landscape", "Landscape"], ["portrait", "Portrait"]]
                        Chip { required property var modelData; text: modelData[1]; implicitHeight: 34; checked: Sys.orientation === modelData[0]; onClicked: Sys.setOrientation(modelData[0]) }
                    }
                }
                Row {
                    spacing: 8
                    Btn { small: true; icon: "approvals"; text: "Lock"; onClicked: Sys.lock() }
                    Btn { small: true; icon: "settings"; text: "Settings"; onClicked: Sys.open("settings") }
                    Btn { small: true; kind: "ghost"; icon: "refresh"; text: "Restart"; onClicked: Store.device("POST", "/power", { action: "restart" }).then(null, function (e) { Store.toast("urgent", e.message); }) }
                    Btn { small: true; kind: "danger"; icon: "stop"; text: "Power off"; onClicked: Store.device("POST", "/power", { action: "poweroff" }).then(null, function (e) { Store.toast("urgent", e.message); }) }
                }
            }

            // ── notifications ──
            Column {
                width: Sys.portrait ? parent.width : parent.width - 432
                height: Sys.portrait ? parent.height - ctl.height - 22 : parent.height
                spacing: 12
                NowPlayingCard { id: nowPlaying }
                RowLayout {
                    width: parent.width
                    height: 40
                    MonoLabel { Layout.fillWidth: true; text: "Notifications" }
                    Txt {
                        visible: Store.notices.some(function (n) { return !n.read; })
                        text: "Mark all read"; color: Theme.accent; font.pixelSize: Theme.tSm + 1
                        MouseArea {
                            anchors.fill: parent; anchors.margins: -10
                            onClicked: Store.api("POST", "/notices/read-all").then(function () {
                                Store.notices.forEach(function (n) { if (!n.read) Store.put("notices", Object.assign({}, n, { read: true })); });
                            }, function (e) { Store.toast("urgent", e.message); })
                        }
                    }
                }
                ListView {
                    width: parent.width
                    height: parent.height - 52 - (nowPlaying.visible ? nowPlaying.height + 12 : 0)
                    clip: true
                    spacing: 8
                    model: Store.notices.slice(0, 40)
                    boundsBehavior: Flickable.StopAtBounds
                    delegate: Card {
                        required property var modelData
                        width: ListView.view.width
                        height: nb.implicitHeight + 26
                        color: modelData.read ? Theme.bg : Theme.surface
                        RowLayout {
                            id: nb
                            x: 16; y: 13
                            width: parent.width - 32
                            spacing: 12
                            Dot { Layout.alignment: Qt.AlignTop; Layout.topMargin: 6; tone: modelData.read ? "" : "accent" }
                            Column {
                                Layout.fillWidth: true
                                spacing: 2
                                Txt { width: parent.width; text: modelData.title; lines: 2; font.weight: modelData.read ? Font.Normal : Font.Medium; font.pixelSize: Theme.tSm + 1 }
                                Txt { visible: !!modelData.body; width: parent.width; text: modelData.body || ""; lines: 2; color: Theme.text2; font.pixelSize: Theme.tXs + 1 }
                            }
                            MonoLabel { Layout.alignment: Qt.AlignTop; text: T.relative(modelData.createdAt, Store.now) }
                        }
                        MouseArea {
                            anchors.fill: parent
                            onClicked: {
                                var n = modelData;
                                if (!n.read) Store.optimistic("notices", n.id, { read: true }, function () { return Store.api("PATCH", "/notices/" + n.id, { read: true }); }, "Could not update");
                                if (n.href) Sys.open("work", n.href); else Sys.shade = false;
                            }
                        }
                    }
                    Txt { visible: !Store.notices.length; anchors.centerIn: parent; text: "No notifications."; color: Theme.text3 }
                }
            }
        }
        // handle: a capsule — swipe up or tap to close
        Rectangle { anchors.horizontalCenter: parent.horizontalCenter; anchors.bottom: parent.bottom; anchors.bottomMargin: 12; width: 48; height: 6; radius: 3; color: Theme.line2 }
        MouseArea {
            anchors.bottom: parent.bottom
            width: parent.width
            height: 34
            property real y0: 0
            onPressed: function (e) { y0 = e.y; }
            onReleased: function (e) { if (e.y - y0 < -10 || Math.abs(e.y - y0) < 4) Sys.shade = false; }
        }
    }
}
