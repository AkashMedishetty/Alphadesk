import QtQuick
import QtQuick.Layouts
import Orbit
import "../js/time.js" as T

// Paired devices with helper actions; pairing sheet showing the 6-digit code.
Item {
    id: s
    readonly property var platformName: ({ macos: "macOS", windows: "Windows", linux: "Linux", android: "Android", ios: "iOS", "orbit-os": "Orbit OS", web: "Web" })
    readonly property var kindIcon: ({ tablet: "tablet", phone: "mobile", desktop: "laptop", helper: "laptop", browser: "link" })
    readonly property string thisDevice: Store.hello ? Store.hello.deviceId : (Store.me ? Store.me.device.id : "")
    readonly property var pairNotices: Store.notices.filter(function (n) { return /pair/i.test(n.title + " " + (n.body || "")) && Store.now - Date.parse(n.createdAt) < 600000; })
    property var prompt: null
    property bool pairing: false

    function can(d, cap) { return d.capabilities.indexOf(cap) >= 0 || d.capabilities.indexOf(cap.replace("_", "-")) >= 0; }
    function ask(d, action, label, placeholder, field) { prompt = { device: d, action: action, label: label, placeholder: placeholder, field: field }; val.text = ""; }
    function submit() {
        var v = val.text.trim();
        if (!prompt || !v) return;
        var p = prompt;
        var args = {};
        if (p.action === "notify") args = { title: "Orbit", body: v }; else args[p.field] = v;
        prompt = null;
        Store.deviceAction(p.device, p.action, args);
    }

    Screen {
        id: scr
        anchors.fill: parent
        gap: Theme.s5
        ScreenHead {
            title: "Devices"
            Btn { kind: "primary"; icon: "plus"; text: "Pair new device"; onClicked: s.pairing = true }
        }
        Grid {
            visible: Store.devices.length > 0
            width: parent.width
            columns: width >= 640 ? 2 : 1
            spacing: 12
            Repeater {
                model: Store.devices
                Card {
                    required property var modelData
                    readonly property var d: modelData
                    width: (scr.innerWidth - 12 * (parent.columns - 1)) / parent.columns
                    implicitHeight: dc.implicitHeight + 36
                    opacity: d.online ? 1 : 0.75
                    Column {
                        id: dc
                        x: 18; y: 18
                        width: parent.width - 36
                        spacing: 14
                        RowLayout {
                            width: parent.width
                            spacing: 12
                            Rectangle { width: 42; height: 42; radius: 21; color: d.online ? Theme.strongSoft : Theme.surface2; Icon { anchors.centerIn: parent; name: s.kindIcon[d.kind] || "devices"; size: 20; color: d.online ? Theme.strong : Theme.text3 } }
                            Column {
                                Layout.fillWidth: true
                                spacing: 4
                                Row {
                                    width: parent.width
                                    spacing: 8
                                    Txt { width: Math.min(implicitWidth, parent.width - (mine.visible ? mine.width + 8 : 0)); text: d.name; font.weight: Font.Medium; lines: 1; anchors.verticalCenter: parent.verticalCenter }
                                    Pill { id: mine; visible: d.id === s.thisDevice; text: "This device"; tone: "strong"; anchors.verticalCenter: parent.verticalCenter }
                                }
                                Row {
                                    spacing: 7
                                    Dot { tone: d.online ? "accent" : ""; size: 6; pulse: false; anchors.verticalCenter: parent.verticalCenter }
                                    MonoLabel { text: (d.online ? "Online" : "Seen " + T.relative(d.lastSeenAt, Store.now)) + " · " + (s.platformName[d.platform] || d.platform); anchors.verticalCenter: parent.verticalCenter }
                                }
                            }
                        }
                        Flow {
                            visible: !!d.status && Object.keys(d.status).length > 0
                            width: parent.width
                            spacing: 18
                            Repeater {
                                model: d.status ? Object.keys(d.status).slice(0, 6) : []
                                Column {
                                    required property var modelData
                                    spacing: 2
                                    MonoLabel { text: modelData.replace(/([a-z])([A-Z])/g, "$1 $2") }
                                    Txt { text: String(d.status[modelData]); font.pixelSize: Theme.tSm + 1 }
                                }
                            }
                        }
                        Flow {
                            visible: d.capabilities.length > 0
                            width: parent.width
                            spacing: 8
                            Btn { visible: s.can(d, "notify"); small: true; icon: "bell"; text: "Notify"; enabled: d.online; onClicked: s.ask(d, "notify", "Send a notification", "Message", "text") }
                            Btn { visible: s.can(d, "clipboard"); small: true; icon: "clipboard"; text: "Clipboard"; enabled: d.online; onClicked: s.ask(d, "clipboard.set", "Send to clipboard", "Text to put on the clipboard", "text") }
                            Btn { visible: s.can(d, "open_url") || s.can(d, "notify"); small: true; icon: "link"; text: "Open URL"; enabled: d.online; onClicked: s.ask(d, "open_url", "Open a link", "https://…", "url") }
                            Btn { visible: s.can(d, "remote_desktop"); small: true; icon: "screen"; text: "Remote"; enabled: d.online; onClicked: Store.deviceAction(d, "remote_desktop") }
                            Btn { visible: s.can(d, "run"); small: true; icon: "terminal"; text: "Run command"; enabled: d.online; onClicked: s.ask(d, "run", "Run a command", "e.g. open -a Keynote", "command") }
                        }
                    }
                }
            }
        }
        Empty { visible: !Store.devices.length; icon: "devices"; text: "No devices yet." }
        Row {
            spacing: 10
            Dot { tone: ""; size: 6; anchors.top: parent.top; anchors.topMargin: 7 }
            Txt { width: scr.innerWidth - 16; text: "Install the Orbit helper on your Mac or PC to send to its clipboard, open links, start remote desktop and run approved commands."; color: Theme.text2; font.pixelSize: Theme.tSm + 1 }
        }
    }

    Sheet {
        visible: !!s.prompt
        title: s.prompt ? s.prompt.label : ""
        onClosed: s.prompt = null
        Txt { width: parent.width; text: s.prompt ? "On " + s.prompt.device.name + (s.prompt.action === "run" ? ". It runs only after you approve it." : ".") : ""; color: Theme.text2 }
        Input { id: val; width: parent.width; placeholderText: s.prompt ? s.prompt.placeholder : ""; monoFont: !!s.prompt && s.prompt.field === "command"; onAccepted: s.submit() }
        Btn { width: parent.width; kind: "primary"; text: s.prompt && s.prompt.action === "run" ? "Request approval" : "Send"; enabled: val.text.trim() !== ""; onClicked: s.submit() }
    }

    Sheet {
        visible: s.pairing
        title: "Pair a new device"
        onClosed: s.pairing = false
        Repeater {
            model: ["On the new device, open your hub: " + Store.hubUrl, "Choose Pair with code and give it a name.", "A 6-digit code appears below (and on the hub console). Type it on the new device."]
            Row {
                required property var modelData
                required property int index
                width: parent.width
                spacing: 14
                Rectangle { width: 28; height: 28; radius: 14; color: Theme.strongSoft; Txt { anchors.centerIn: parent; text: index + 1; color: Theme.strong; font.family: Theme.mono; font.pixelSize: Theme.tSm } }
                Txt { width: parent.width - 42; text: modelData; color: Theme.text2; anchors.verticalCenter: parent.verticalCenter }
            }
        }
        Repeater {
            model: s.pairNotices
            Card {
                required property var modelData
                readonly property var code: /(\d{3})\s?(\d{3})/.exec(modelData.title + " " + (modelData.body || ""))
                width: parent.width
                implicitHeight: 104
                Column {
                    anchors.centerIn: parent
                    spacing: 6
                    Txt { text: parent.parent.code ? parent.parent.code[1] + " " + parent.parent.code[2] : modelData.title; font.family: Theme.mono; font.pixelSize: 40; font.letterSpacing: 4; color: Theme.strong; anchors.horizontalCenter: parent.horizontalCenter }
                    MonoLabel { visible: !!modelData.body; text: modelData.body || ""; anchors.horizontalCenter: parent.horizontalCenter }
                }
            }
        }
        Row {
            visible: !s.pairNotices.length
            spacing: 12
            DotLoader { size: 6; anchors.verticalCenter: parent.verticalCenter }
            Txt { text: "Waiting for a device to ask to pair"; color: Theme.text2; anchors.verticalCenter: parent.verticalCenter }
        }
    }
}
