import QtQuick
import QtQuick.Layouts
import Orbit

// This tablet: WhatsApp panel, battery, brightness, Wi-Fi, system, restart / power off.
Screen {
    id: s
    gap: Theme.s5
    property var st: null
    property bool offline: false
    property var nets: []
    property bool scanning: false
    property string joining: ""
    property bool busy: false
    property string confirmPower: ""
    Timer { id: powerTimer; interval: 4000; onTriggered: s.confirmPower = "" }
    Timer { interval: 15000; running: s.visible; repeat: true; triggeredOnStart: true; onTriggered: s.refresh() }
    Timer { id: brightTimer; interval: 60; onTriggered: Store.device("POST", "/brightness", { percent: s.brightPct }).then(null, function () {}) }
    property bool dragging: false
    readonly property int brightPct: Math.round(3 + bright.value * 97)
    Component.onCompleted: refresh().then(function () { if (s.st && s.st.wifi.enabled) s.scan(); })

    function refresh() {
        return Store.device("GET", "/status").then(function (r) {
            s.st = r; s.offline = false;
            if (r.brightness && !s.dragging) bright.value = (r.brightness.percent - 3) / 97;
        }, function () { s.offline = true; });
    }
    function scan() {
        scanning = true;
        Store.device("GET", "/wifi/networks").then(function (r) { s.nets = r.networks; s.scanning = false; },
            function (e) { s.scanning = false; Store.toast("urgent", "Wi-Fi scan failed: " + e.message); });
    }
    function toggleWifi() {
        if (!st) return;
        busy = true;
        Store.device("POST", "/wifi/radio", { on: !st.wifi.enabled }).then(function () { return s.refresh(); }).then(function () {
            s.busy = false;
            if (s.st && s.st.wifi.enabled) s.scan();
        }, function (e) { s.busy = false; Store.toast("urgent", e.message); });
    }
    function join(n) {
        if (n.secure && joining !== n.ssid) { joining = n.ssid; return; }
        busy = true;
        var body = { ssid: n.ssid };
        if (n.secure) body.password = pw.text;
        Store.device("POST", "/wifi/connect", body).then(function () {
            s.busy = false; s.joining = ""; pw.text = "";
            Store.toast("success", "Connected to " + n.ssid);
            s.refresh(); s.scan();
        }, function (e) { s.busy = false; Store.toast("urgent", "Could not join " + n.ssid + ": " + e.message); });
    }
    function power(action) {
        if (confirmPower !== action) { confirmPower = action; powerTimer.restart(); return; }
        Store.device("POST", "/power", { action: action }).then(null, function (e) { Store.toast("urgent", e.message); });
    }
    readonly property string uptime: st && st.os.uptimeS ? Math.floor(st.os.uptimeS / 3600) + " h " + Math.floor((st.os.uptimeS % 3600) / 60) + " min" : "—"

    ScreenHead { title: "This tablet" }
    Empty { visible: s.offline; text: "The tablet’s device service isn’t answering (orbit-device on 127.0.0.1:8790)." }

    Column {
        visible: !s.offline
        width: parent.width
        spacing: Theme.s5

        Card {
            width: parent.width
            implicitHeight: wa.implicitHeight
            Row1 {
                id: wa
                last: true
                onClicked: Store.showApp("whatsapp")
                Rectangle { width: 38; height: 38; radius: 19; color: Theme.strongSoft; Icon { anchors.centerIn: parent; name: "whatsapp"; size: 19; color: Theme.strong } }
                Column {
                    Layout.fillWidth: true
                    spacing: 2
                    Txt { text: "WhatsApp"; font.weight: Font.Medium }
                    Txt { width: parent.width; text: "Personal chats, linked to your phone. “◀ Orbit” comes back."; color: Theme.text2; font.pixelSize: Theme.tSm; lines: 1 }
                }
                Icon { name: "chevron"; size: 16; color: Theme.text3 }
            }
        }

        SectionHead { title: "Power" }
        Card {
            width: parent.width
            implicitHeight: pc.implicitHeight
            Column {
                id: pc
                width: parent.width
                Row1 {
                    tappable: false
                    Icon { name: "bolt"; color: Theme.strong }
                    Txt { Layout.fillWidth: true; text: "Battery"; font.weight: Font.Medium }
                    MonoLabel { text: (s.st && s.st.battery.percent !== null ? s.st.battery.percent : "—") + "%" + (s.st && s.st.battery.charging ? " · charging" : "") }
                }
                Row1 {
                    last: true
                    tappable: false
                    Icon { name: "sun"; color: Theme.strong }
                    LineSlider {
                        id: bright
                        Layout.fillWidth: true
                        value: 0.8
                        onMoved: { s.dragging = true; brightTimer.restart(); dragEnd.restart(); }
                        Timer { id: dragEnd; interval: 1200; onTriggered: s.dragging = false }
                    }
                    MonoLabel { text: s.brightPct + "%"; horizontalAlignment: Text.AlignRight; Layout.preferredWidth: 40 }
                }
            }
        }

        SectionHead {
            title: "Wi-Fi"
            Toggle { visible: !!s.st && s.st.wifi.available; checked: !!s.st && s.st.wifi.enabled; enabled: !s.busy; onToggled: s.toggleWifi() }
        }
        Empty { visible: !!s.st && !s.st.wifi.available; text: "No Wi-Fi adapter yet." }
        Card {
            visible: !!s.st && s.st.wifi.available && s.st.wifi.enabled
            width: parent.width
            implicitHeight: wl.implicitHeight
            Column {
                id: wl
                width: parent.width
                Repeater {
                    model: s.nets
                    Column {
                        required property var modelData
                        required property int index
                        width: wl.width
                        Row1 {
                            last: index === s.nets.length - 1 && s.joining !== modelData.ssid
                            enabled: !s.busy
                            onClicked: if (!modelData.active) s.join(modelData)
                            Column {
                                Layout.fillWidth: true
                                spacing: 3
                                Txt { text: modelData.ssid; font.weight: Font.Medium; color: modelData.active ? Theme.strong : Theme.text }
                                MonoLabel { text: (modelData.active ? "Connected" : modelData.secure ? "Secured" : "Open") + " · " + modelData.signal + "%" }
                            }
                            Dot { visible: modelData.active; tone: "accent" }
                        }
                        Row1 {
                            visible: s.joining === modelData.ssid
                            tappable: false
                            last: index === s.nets.length - 1
                            Input { id: pwField; Layout.fillWidth: true; echoMode: TextInput.Password; placeholderText: "Password"; onTextChanged: pw.text = text; onAccepted: s.join(modelData) }
                            Btn { kind: "primary"; text: "Join"; enabled: !s.busy && pwField.text !== ""; onClicked: s.join(modelData) }
                        }
                    }
                }
                Row1 { visible: !s.nets.length; last: true; tappable: false; DotLoader { visible: s.scanning; size: 6 } Txt { text: s.scanning ? "Searching" : "No networks found."; color: Theme.text2 } }
            }
        }
        QtObject { id: pw; property string text: "" }
        Btn { visible: !!s.st && s.st.wifi.enabled; kind: "ghost"; icon: "refresh"; text: s.scanning ? "Searching" : "Search again"; enabled: !s.scanning; onClicked: s.scan() }

        SectionHead { title: "System" }
        Card {
            width: parent.width
            implicitHeight: sy.implicitHeight
            Column {
                id: sy
                width: parent.width
                Row1 { tappable: false; Txt { Layout.fillWidth: true; text: "Orbit OS"; color: Theme.text2 } MonoLabel { text: s.st && s.st.os.release ? s.st.os.release : "—" } }
                Row1 { last: true; tappable: false; Txt { Layout.fillWidth: true; text: "Up for"; color: Theme.text2 } MonoLabel { text: s.uptime } }
            }
        }
        Flow {
            width: parent.width
            spacing: 10
            Btn { icon: "refresh"; text: s.confirmPower === "restart" ? "Tap again to restart" : "Restart"; onClicked: s.power("restart") }
            Btn { kind: "danger"; icon: "stop"; text: s.confirmPower === "poweroff" ? "Tap again to power off" : "Power off"; onClicked: s.power("poweroff") }
        }
    }
}
