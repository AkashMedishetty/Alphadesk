import QtQuick
import QtQuick.Layouts
import Orbit

// First run: set up the hub owner (Orbit OS hands over the setup secret) or pair with a code.
Rectangle {
    id: ob
    color: Theme.bg
    property string mode: Native.orbitOS ? "setup" : "choose"
    property string pairingId: ""
    property bool busy: false
    property string error: ""
    Component.onCompleted: {
        // A hub that already has an owner: pair this tablet's shell instead of setting it up.
        Store.api("GET", "/health", undefined, { auth: false }).then(function (h) {
            if (h && h.setup && ob.mode !== "code") ob.mode = Native.orbitOS ? "pair" : "choose";
        }, function () {});
        if (Native.orbitOS) Store.device("GET", "/setup-secret").then(function (r) { if (r.secret && !secret.text) secret.text = r.secret; }, function () {});
    }
    // Orbit OS: the hub runs on this tablet, so the device service can read the code it printed.
    Timer {
        id: autoCode
        interval: 700
        repeat: true
        property int tries: 0
        onTriggered: {
            if (++tries > 8 || ob.mode !== "code" || ob.busy) { stop(); return; }
            Store.device("GET", "/pair-code").then(function (r) {
                if (r.code && ob.mode === "code" && !ob.busy) { autoCode.stop(); code.text = r.code.slice(0, 3) + " " + r.code.slice(3); ob.completePair(); }
            }, function () { autoCode.stop(); });
        }
    }

    function issued(r) { Store.setAuth(r.deviceToken, { user: r.user, device: r.device }); }
    function run(p) {
        busy = true; error = "";
        p.then(function () { ob.busy = false; }, function (e) { ob.busy = false; ob.error = e.message; });
    }
    function setup() {
        run(Store.api("POST", "/bootstrap", { ownerName: owner.text.trim(), deviceName: devName.text.trim(), kind: "tablet", platform: "orbit-os", setupSecret: secret.text.trim() }, { auth: false }).then(issued));
    }
    function startPair() {
        run(Store.api("POST", "/pair/start", { name: devName.text.trim(), kind: "tablet", platform: "orbit-os" }, { auth: false }).then(function (r) { ob.pairingId = r.pairingId; code.text = ""; ob.mode = "code"; if (Native.orbitOS) { autoCode.tries = 0; autoCode.start(); } }));
    }
    function completePair() {
        run(Store.api("POST", "/pair/complete", { pairingId: pairingId, code: code.text.replace(/\D/g, "") }, { auth: false }).then(issued));
    }

    Flickable {
        anchors.fill: parent
        contentHeight: inner.implicitHeight + 80
        boundsBehavior: Flickable.StopAtBounds
        Column {
            id: inner
            width: Math.min(420, ob.width - 48)
            x: (ob.width - width) / 2
            y: 40
            spacing: 16
            OrbitLogo { size: 64; anchors.horizontalCenter: parent.horizontalCenter }
            Txt { text: "Orbit"; font.pixelSize: Theme.t2xl; font.weight: Font.Bold; anchors.horizontalCenter: parent.horizontalCenter }
            Txt { text: "Everything you’re juggling, in one calm place."; color: Theme.text2; anchors.horizontalCenter: parent.horizontalCenter }
            Item { width: 1; height: 8 }

            Column {
                visible: ob.mode === "choose"
                width: parent.width
                spacing: 12
                Repeater {
                    model: [{ m: "setup", icon: "spark", t: "Set up this hub", s: "First time? Create the owner account." }, { m: "pair", icon: "link", t: "Pair with code", s: "Join from a device that’s already set up." }]
                    Card {
                        required property var modelData
                        width: inner.width
                        implicitHeight: 72
                        RowLayout {
                            anchors.fill: parent
                            anchors.margins: 16
                            spacing: 14
                            Icon { name: modelData.icon; size: 22; color: Theme.accent }
                            Column { Layout.fillWidth: true; Txt { text: modelData.t; font.weight: Font.DemiBold } Txt { text: modelData.s; color: Theme.text3; font.pixelSize: Theme.tSm } }
                            Icon { name: "chevron"; size: 18; color: Theme.text3 }
                        }
                        Press { onClicked: ob.mode = modelData.m }
                    }
                }
            }

            Column {
                visible: ob.mode === "setup" || ob.mode === "pair"
                width: parent.width
                spacing: 14
                Field { visible: ob.mode === "setup"; label: "Your name"; Input { id: owner } }
                Field { label: ob.mode === "pair" ? "Name this device" : "This device"; Input { id: devName; text: "Orbit tablet" } }
                Field { visible: ob.mode === "setup"; label: "Setup secret"; hint: Native.orbitOS ? "Filled in by this tablet’s hub." : "Printed in the hub’s console on first start (ORBIT_SETUP_SECRET)."; Input { id: secret; echoMode: TextInput.Password; monoFont: true } }
                Txt { visible: ob.error !== ""; width: parent.width; text: ob.error; color: Theme.urgent; font.pixelSize: Theme.tSm }
                Btn {
                    width: parent.width; kind: "primary"
                    text: ob.mode === "setup" ? (ob.busy ? "Setting up…" : "Create hub owner") : (ob.busy ? "Requesting…" : "Get a pairing code")
                    enabled: !ob.busy && devName.text.trim() !== "" && (ob.mode === "pair" || (owner.text.trim() !== "" && secret.text.trim() !== ""))
                    onClicked: ob.mode === "setup" ? ob.setup() : ob.startPair()
                }
                Btn { width: parent.width; kind: "ghost"; text: "Back"; onClicked: ob.mode = "choose" }
            }

            Column {
                visible: ob.mode === "code"
                width: parent.width
                spacing: 14
                Txt { width: parent.width; horizontalAlignment: Text.AlignHCenter; text: "A 6-digit code just appeared on your other Orbit devices (and the hub console). Enter it here."; color: Theme.text2 }
                Input { id: code; width: parent.width; horizontalAlignment: Text.AlignHCenter; font.pixelSize: 28; font.letterSpacing: 6; placeholderText: "000 000"; inputMethodHints: Qt.ImhDigitsOnly; maximumLength: 7 }
                Txt { visible: ob.error !== ""; width: parent.width; text: ob.error; color: Theme.urgent; font.pixelSize: Theme.tSm }
                Btn { width: parent.width; kind: "primary"; text: ob.busy ? "Pairing…" : "Pair this device"; enabled: !ob.busy && code.text.replace(/\D/g, "").length === 6; onClicked: ob.completePair() }
                Btn { width: parent.width; kind: "ghost"; text: "Start over"; onClicked: ob.mode = "pair" }
            }
        }
    }
}
