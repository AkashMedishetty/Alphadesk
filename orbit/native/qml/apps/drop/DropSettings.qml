import QtQuick
import QtQuick.Layouts
import Orbit
import "../../js/drop.js" as F

// Drop settings: the name other devices see, receiving on/off, known devices only, where files
// go, known devices, adding a device by address (venue networks), and where to get LocalSend.
Screen {
    id: ds
    property var client: null
    signal closed()
    gap: Theme.s5
    readonly property var st: client ? client.settings : ({})
    readonly property bool narrow: innerWidth < 520

    function tilde(p) { return p.indexOf(Files.home + "/") === 0 ? "~" + p.slice(Files.home.length) : p; }
    function save(body, msg) {
        return client.act("POST", "/settings", body).then(function () { if (msg) Store.toast("success", msg); });
    }

    BackHead { title: "Drop settings"; sub: "LocalSend on this tablet"; backAction: function () { ds.closed(); } }

    Card {
        width: parent.width
        implicitHeight: col1.implicitHeight + 2 * Theme.s5
        Column {
            id: col1
            x: Theme.s5; y: Theme.s5
            width: parent.width - 2 * Theme.s5
            spacing: Theme.s4
            Field {
                label: "Name on other devices"
                hint: "Phones and computers see this in LocalSend."
                RowLayout {
                    spacing: 10
                    Input { id: alias; Layout.fillWidth: true; text: ds.st.alias || ""; maximumLength: 60 }
                    Btn { text: "Save"; enabled: alias.text.trim() !== "" && alias.text.trim() !== ds.st.alias; onClicked: ds.save({ alias: alias.text }, "Name saved") }
                }
            }
            RowLayout {
                width: parent.width
                spacing: 14
                Column {
                    Layout.fillWidth: true
                    spacing: 2
                    Txt { width: parent.width; text: "Receive files"; font.weight: Font.Medium }
                    Txt { width: parent.width; text: "Off: nearby devices can still see this tablet, but cannot send to it."; color: Theme.text3; font.pixelSize: Theme.tXs }
                }
                Toggle {
                    checked: ds.st.receive !== false
                    onToggled: function (on) { Native.save("drop", on ? "" : "off"); ds.save({ receive: on }); }
                }
            }
            RowLayout {
                width: parent.width
                spacing: 14
                Column {
                    Layout.fillWidth: true
                    spacing: 2
                    Txt { width: parent.width; text: "Only from known devices"; font.weight: Font.Medium }
                    Txt { width: parent.width; text: "Requests from other devices are turned away without asking. A device becomes known when you tick \"Remember this device\"."; color: Theme.text3; font.pixelSize: Theme.tXs }
                }
                Toggle { checked: !!ds.st.knownOnly; onToggled: function (on) { ds.save({ knownOnly: on }); } }
            }
            Field {
                label: "Save received files in"
                RowLayout {
                    spacing: 10
                    Input { id: dest; Layout.fillWidth: true; text: ds.tilde(ds.st.dest || ""); monoFont: true; font.pixelSize: 14 }
                    Btn { text: "Save"; enabled: dest.text.trim() !== "" && dest.text.trim() !== ds.tilde(ds.st.dest || ""); onClicked: ds.save({ dest: dest.text.trim() }, "Folder saved") }
                }
            }
        }
    }

    SectionHead { title: "Known devices"; extra: ds.client ? String(ds.client.known.length) : "" }
    Empty { visible: !ds.client || ds.client.known.length === 0; text: "No known devices yet." }
    Card {
        visible: !!ds.client && ds.client.known.length > 0
        width: parent.width
        implicitHeight: kc.implicitHeight
        Column {
            id: kc
            width: parent.width
            Repeater {
                model: ds.client ? ds.client.known : []
                Row1 {
                    required property var modelData
                    required property int index
                    tappable: false
                    last: index === ds.client.known.length - 1
                    Icon { name: F.peerIcon(modelData); size: 20; color: Theme.text2 }
                    Column {
                        Layout.fillWidth: true
                        Txt { width: parent.width; text: modelData.alias; lines: 1; font.weight: Font.Medium }
                        MonoLabel { width: parent.width; text: F.peerModel(modelData) + " · " + modelData.fingerprint.slice(0, 12) }
                    }
                    Btn { small: true; kind: "ghost"; text: "Forget"; onClicked: ds.client.act("POST", "/known", { fingerprint: modelData.fingerprint, known: false }) }
                }
            }
        }
    }

    SectionHead { title: "Can't see a device?" }
    Card {
        width: parent.width
        implicitHeight: col2.implicitHeight + 2 * Theme.s5
        Column {
            id: col2
            x: Theme.s5; y: Theme.s5
            width: parent.width - 2 * Theme.s5
            spacing: Theme.s3
            Txt { width: parent.width; color: Theme.text2; font.pixelSize: Theme.tSm; text: "Both devices must be on the same Wi-Fi. Some venue and hotel networks keep devices apart; a phone hotspot works instead. In LocalSend, the device's address is under Settings → Network." }
            Flow {
                width: parent.width
                spacing: 10
                Input { id: ip; width: ds.narrow ? parent.width : 220; placeholderText: "192.168.1.24"; monoFont: true; inputMethodHints: Qt.ImhPreferNumbers }
                Btn {
                    text: "Add by address"
                    enabled: ip.text.trim() !== ""
                    onClicked: ds.client.act("POST", "/connect", { host: ip.text.trim() }).then(function (r) { ip.text = ""; Store.toast("success", r.peer.alias + " added"); })
                }
                Btn {
                    kind: "ghost"
                    icon: "search"
                    text: "Search the whole network"
                    onClicked: { Store.toast("info", "Searching this network. This takes up to a minute."); ds.client.act("POST", "/scan", { deep: true }); }
                }
            }
        }
    }

    SectionHead { title: "This tablet" }
    Card {
        width: parent.width
        implicitHeight: col3.implicitHeight + 2 * Theme.s5
        Column {
            id: col3
            x: Theme.s5; y: Theme.s5
            width: parent.width - 2 * Theme.s5
            spacing: 8
            Repeater {
                model: ds.client && ds.client.me ? [
                    ["Address", (ds.client.me.addresses.length ? ds.client.me.addresses.join(", ") : "Not on a network") + " · port " + ds.client.me.port],
                    ["Fingerprint", ds.client.me.fingerprint.match(/.{1,4}/g).slice(0, 8).join(" ")],
                    ["Protocol", "LocalSend " + ds.client.me.version + " · HTTPS"]
                ] : []
                RowLayout {
                    required property var modelData
                    width: col3.width
                    spacing: 12
                    MonoLabel { text: modelData[0]; Layout.preferredWidth: 96 }
                    Txt { Layout.fillWidth: true; text: modelData[1]; font.family: Theme.mono; font.pixelSize: Theme.tXs; color: Theme.text2; lines: 2 }
                }
            }
        }
    }

    SectionHead { title: "Get LocalSend (free)" }
    Card {
        width: parent.width
        implicitHeight: col4.implicitHeight
        Column {
            id: col4
            width: parent.width
            Repeater {
                model: [
                    ["mobile", "iPhone and iPad", "App Store: LocalSend"],
                    ["mobile", "Android", "Google Play or F-Droid: LocalSend"],
                    ["laptop", "Mac", "Mac App Store, or brew install --cask localsend"],
                    ["laptop", "Windows", "Microsoft Store, or winget install LocalSend.LocalSend"],
                    ["laptop", "Linux", "Flathub (org.localsend.localsend_app) or localsend.org"]
                ]
                Row1 {
                    required property var modelData
                    required property int index
                    tappable: false
                    last: index === 4
                    Icon { name: modelData[0]; size: 20; color: Theme.text2 }
                    Txt { text: modelData[1]; font.weight: Font.Medium; Layout.preferredWidth: ds.narrow ? 110 : 150 }
                    Txt { Layout.fillWidth: true; text: modelData[2]; color: Theme.text2; font.pixelSize: Theme.tSm; lines: 2 }
                }
            }
        }
    }
}
