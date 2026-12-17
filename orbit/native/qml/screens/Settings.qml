import QtQuick
import QtQuick.Layouts
import Orbit

// Appearance, hub address, this device, sign out.
Screen {
    id: s
    gap: Theme.s5
    property bool confirmOut: false
    Timer { id: outTimer; interval: 4000; onTriggered: s.confirmOut = false }
    ScreenHead { title: "Settings" }

    SectionHead { title: "Appearance" }
    Flow {
        width: parent.width
        spacing: Theme.s2
        Repeater {
            model: [["system", "Follow the tablet"], ["light", "Day"], ["dark", "Night ink"]]
            Chip { required property var modelData; text: modelData[1]; checked: Theme.pref === modelData[0]; onClicked: Store.setTheme(modelData[0]) }
        }
    }

    SectionHead { title: "Hub"; ConnPill { } }
    Card {
        width: parent.width
        implicitHeight: hc.implicitHeight + 40
        Column {
            id: hc
            x: 20; y: 20
            width: parent.width - 40
            spacing: 14
            Field { label: "Hub address"; hint: "Orbit OS runs its own hub on this tablet (" + Native.hubUrl + "). Change it only to use a hub elsewhere."; Input { id: hub; text: Store.hubUrl; inputMethodHints: Qt.ImhUrlCharactersOnly | Qt.ImhNoAutoUppercase } }
            Btn { text: "Save address"; enabled: hub.text.trim().replace(/\/+$/, "") !== Store.hubUrl; onClicked: { Store.setHubUrl(hub.text); Store.toast("success", "Hub address saved"); } }
        }
    }
    Card {
        visible: Store.mockAI
        width: parent.width
        implicitHeight: dm.implicitHeight + 40
        Column {
            id: dm
            x: 20; y: 20
            width: parent.width - 40
            spacing: 10
            MonoLabel { text: "Demo AI" }
            Txt { width: parent.width; color: Theme.text2; font.pixelSize: Theme.tSm; text: "Your hub has no Anthropic API key, so Orbit uses a rule-based planner. Reminders, approvals and sessions all work; answers are simulated. Set ANTHROPIC_API_KEY on the hub to switch on Claude." }
        }
    }

    SectionHead { title: "This device" }
    Card {
        width: parent.width
        implicitHeight: dl.implicitHeight
        Column {
            id: dl
            width: parent.width
            Repeater {
                model: [
                    ["Signed in as", Store.me ? Store.me.user.name : "—"],
                    ["Device", Store.me ? Store.me.device.name : "—"],
                    ["Time zone", Native.timeZone],
                    ["Orbit", "native " + Native.version + (Store.hello ? " · hub " + Store.hello.version : "")]
                ]
                Row1 {
                    required property var modelData
                    required property int index
                    last: index === 3
                    tappable: false
                    Txt { Layout.fillWidth: true; text: modelData[0]; color: Theme.text2 }
                    Txt { Layout.maximumWidth: dl.width * 0.6; text: modelData[1]; lines: 1; horizontalAlignment: Text.AlignRight }
                }
            }
        }
    }
    Btn {
        width: parent.width
        kind: "danger"
        icon: "x"
        text: s.confirmOut ? "Tap again to sign out" : "Sign out of this device"
        onClicked: { if (!s.confirmOut) { s.confirmOut = true; outTimer.restart(); } else Store.signOut(); }
    }
}
