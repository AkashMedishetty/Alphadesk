import QtQuick
import QtQuick.Layouts
import QtQuick.Controls.Basic
import Orbit
import "../js/time.js" as T

// Pull-down shade: quick settings (left) and notifications (right). Swipe up or tap below to close.
Item {
    id: sh
    readonly property var toneOf: ({ urgent: "urgent", warn: "warn", success: "live", info: "accent" })
    Rectangle { anchors.fill: parent; color: "#000"; opacity: 0.5 * (panel.y + panel.height) / panel.height; MouseArea { anchors.fill: parent; onClicked: Sys.shade = false } }
    Rectangle {
        id: panel
        width: parent.width
        height: Math.min(parent.height - 40, 470)
        y: Sys.shade ? 0 : -height
        Behavior on y { NumberAnimation { duration: 200; easing.type: Easing.OutCubic } }
        color: Theme.surface
        radius: 22
        Rectangle { width: parent.width; height: 22; color: parent.color }
        MouseArea { anchors.fill: parent }

        Row {
            x: 22; y: 18
            width: parent.width - 44
            height: parent.height - 44
            spacing: 22

            // ── quick settings ──
            Column {
                width: Math.min(420, parent.width * 0.48)
                spacing: 14
                Row {
                    spacing: 10
                    Txt { text: T.fmtTime(Store.now); font.pixelSize: Theme.tXl; font.weight: Font.DemiBold }
                    Txt { text: T.fmtLongDate(Store.now); color: Theme.text2; anchors.baseline: parent.children[0].baseline }
                }
                Grid {
                    columns: 2
                    spacing: 10
                    width: parent.width
                    Repeater {
                        model: [
                            { k: "wifi", icon: "link", label: "Wi-Fi", sub: Sys.wifiOn ? (Sys.ssid || "On") : "Off", on: Sys.wifiOn },
                            { k: "dnd", icon: "moon", label: "Do not disturb", sub: Sys.dnd ? "On" : "Off", on: Sys.dnd },
                            { k: "theme", icon: Theme.dark ? "moon" : "sun", label: "Appearance", sub: Theme.dark ? "Dark" : "Light", on: false },
                            { k: "lock", icon: "approvals", label: "Lock", sub: Sys.pin ? "PIN set" : "Swipe", on: false }
                        ]
                        Rectangle {
                            required property var modelData
                            width: (parent.width - 10) / 2
                            height: 60
                            radius: 16
                            color: modelData.on ? Theme.accent : Theme.surface2
                            Row {
                                x: 14
                                anchors.verticalCenter: parent.verticalCenter
                                spacing: 10
                                Icon { name: modelData.icon; size: 20; color: modelData.on ? Theme.accentInk : Theme.text; anchors.verticalCenter: parent.verticalCenter }
                                Column {
                                    Txt { text: modelData.label; font.weight: Font.DemiBold; font.pixelSize: Theme.tSm; color: modelData.on ? Theme.accentInk : Theme.text }
                                    Txt { text: modelData.sub; font.pixelSize: Theme.tXs; color: modelData.on ? Theme.accentInk : Theme.text2; lines: 1; width: 130 }
                                }
                            }
                            Press {
                                onClicked: {
                                    switch (modelData.k) {
                                    case "wifi": Store.device("POST", "/wifi/radio", { on: !Sys.wifiOn }).then(function () { Sys.refresh(); }, function (e) { Store.toast("urgent", e.message); }); break;
                                    case "dnd": Sys.dnd = !Sys.dnd; break;
                                    case "theme": Store.setTheme(Theme.dark ? "light" : "dark"); break;
                                    case "lock": Sys.lock(); break;
                                    }
                                }
                            }
                        }
                    }
                }
                RowLayout {
                    width: parent.width
                    spacing: 12
                    Icon { name: "sun"; size: 20; color: Theme.text2 }
                    Slider { Layout.fillWidth: true; from: 3; to: 100; value: Sys.brightness; onMoved: Sys.setBrightness(value) }
                    Txt { text: Sys.brightness + "%"; color: Theme.text2; font.pixelSize: Theme.tSm; Layout.preferredWidth: 40 }
                }
                Flow {
                    width: parent.width
                    spacing: 8
                    Repeater {
                        model: Sys.scenes
                        Chip { required property var modelData; text: modelData.name; implicitHeight: 38; checked: Sys.scene === modelData.id; onClicked: Sys.setScene(modelData.id) }
                    }
                }
                Row {
                    spacing: 8
                    Btn { small: true; icon: "settings"; text: "Settings"; onClicked: Sys.open("settings") }
                    Btn { small: true; icon: "refresh"; text: "Restart"; onClicked: Store.device("POST", "/power", { action: "restart" }).then(null, function (e) { Store.toast("urgent", e.message); }) }
                    Btn { small: true; kind: "danger"; icon: "stop"; text: "Power off"; onClicked: Store.device("POST", "/power", { action: "poweroff" }).then(null, function (e) { Store.toast("urgent", e.message); }) }
                }
            }

            // ── notifications ──
            Column {
                width: parent.width - x
                height: parent.height
                spacing: 10
                RowLayout {
                    width: parent.width
                    Txt { Layout.fillWidth: true; text: "Notifications"; font.pixelSize: Theme.tMd; font.weight: Font.DemiBold }
                    Btn {
                        visible: Store.notices.some(function (n) { return !n.read; })
                        small: true; kind: "ghost"; text: "Mark all read"
                        onClicked: Store.api("POST", "/notices/read-all").then(function () {
                            Store.notices.forEach(function (n) { if (!n.read) Store.put("notices", Object.assign({}, n, { read: true })); });
                        }, function (e) { Store.toast("urgent", e.message); })
                    }
                }
                ListView {
                    width: parent.width
                    height: parent.height - 50
                    clip: true
                    spacing: 8
                    model: Store.notices.slice(0, 40)
                    boundsBehavior: Flickable.StopAtBounds
                    delegate: Rectangle {
                        required property var modelData
                        width: ListView.view.width
                        height: nb.implicitHeight + 22
                        radius: 14
                        color: modelData.read ? Theme.surface2 : Theme.surface3
                        RowLayout {
                            id: nb
                            x: 14; y: 11
                            width: parent.width - 28
                            spacing: 10
                            Dot { Layout.alignment: Qt.AlignTop; Layout.topMargin: 6; tone: sh.toneOf[modelData.level] || "" }
                            Column {
                                Layout.fillWidth: true
                                Txt { width: parent.width; text: modelData.title; lines: 2; font.weight: modelData.read ? Font.Normal : Font.DemiBold; font.pixelSize: Theme.tSm }
                                Txt { visible: !!modelData.body; width: parent.width; text: modelData.body || ""; lines: 2; color: Theme.text2; font.pixelSize: Theme.tXs }
                            }
                            Txt { Layout.alignment: Qt.AlignTop; text: T.relative(modelData.createdAt, Store.now); color: Theme.text3; font.pixelSize: Theme.t2xs }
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
                    Txt { visible: !Store.notices.length; anchors.centerIn: parent; text: "No notifications"; color: Theme.text3 }
                }
            }
        }
        // grab handle: swipe up to close
        Rectangle { anchors.horizontalCenter: parent.horizontalCenter; anchors.bottom: parent.bottom; anchors.bottomMargin: 8; width: 44; height: 5; radius: 3; color: Theme.line2 }
        MouseArea {
            anchors.bottom: parent.bottom
            width: parent.width
            height: 26
            property real y0: 0
            onPressed: function (e) { y0 = e.y; }
            onReleased: function (e) { if (e.y - y0 < -10 || Math.abs(e.y - y0) < 4) Sys.shade = false; }
        }
    }
}
