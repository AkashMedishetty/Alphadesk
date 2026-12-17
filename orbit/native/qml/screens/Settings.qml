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
    Card {
        width: parent.width
        implicitHeight: 60
        Row {
            anchors.fill: parent
            anchors.margins: 6
            spacing: 6
            Repeater {
                model: [["system", "System", "devices"], ["dark", "Dark", "moon"], ["light", "Light", "sun"]]
                Rectangle {
                    required property var modelData
                    width: (parent.width - 12) / 3
                    height: parent.height
                    radius: Theme.rSm
                    color: Theme.pref === modelData[0] ? Theme.surface3 : "transparent"
                    Row {
                        anchors.centerIn: parent
                        spacing: 8
                        Icon { name: modelData[2]; size: 18; color: Theme.pref === modelData[0] ? Theme.accent : Theme.text2 }
                        Txt { text: modelData[1]; font.weight: Font.DemiBold; font.pixelSize: Theme.tSm; color: Theme.pref === modelData[0] ? Theme.text : Theme.text2 }
                    }
                    Press { onClicked: Store.setTheme(modelData[0]) }
                }
            }
        }
    }

    SectionHead { title: "Hub"; ConnPill { } }
    Card {
        width: parent.width
        implicitHeight: hc.implicitHeight + 32
        Column {
            id: hc
            x: 16; y: 16
            width: parent.width - 32
            spacing: 12
            Field { label: "Hub address"; hint: "Orbit OS runs its own hub on this tablet (" + Native.hubUrl + "). Change it only to use a hub elsewhere."; Input { id: hub; text: Store.hubUrl; inputMethodHints: Qt.ImhUrlCharactersOnly | Qt.ImhNoAutoUppercase } }
            Btn { text: "Save"; enabled: hub.text.trim().replace(/\/+$/, "") !== Store.hubUrl; onClicked: { Store.setHubUrl(hub.text); Store.toast("success", "Hub address saved"); } }
        }
    }
    Card {
        visible: Store.mockAI
        width: parent.width
        implicitHeight: dm.implicitHeight + 32
        Column {
            id: dm
            x: 16; y: 16
            width: parent.width - 32
            spacing: 8
            Pill { text: "Demo AI"; tone: "accent" }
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
                    Txt { text: modelData[1] }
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
