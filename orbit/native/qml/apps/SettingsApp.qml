import QtQuick
import QtQuick.Layouts
import QtQuick.Controls.Basic
import Orbit

// System settings: tablet (Wi-Fi, brightness, power), scenes, lock & PIN, gestures & keyboard,
// account/hub, apps, about.
Item {
    id: st
    property string page: "tablet"
    function back() { return false; }
    readonly property var pages: [["tablet", "Tablet & Wi-Fi", "screen"], ["scenes", "Scenes", "play"], ["security", "Lock & PIN", "approvals"], ["gestures", "Gestures & keyboard", "mobile"], ["apps", "Apps", "more"], ["account", "Account & hub", "user"]]
    property string newPin: ""

    Rectangle {
        id: side
        width: 250
        height: parent.height
        color: Theme.bg2
        Rectangle { anchors.right: parent.right; width: 1; height: parent.height; color: Theme.line }
        Column {
            x: 12; y: 18
            width: parent.width - 24
            spacing: 4
            Txt { x: 10; text: "Settings"; font.pixelSize: Theme.tXl; font.weight: Font.DemiBold; bottomPadding: 10 }
            Repeater {
                model: st.pages
                Rectangle {
                    required property var modelData
                    width: parent.width
                    height: 46
                    radius: 10
                    color: st.page === modelData[0] ? Theme.surface2 : "transparent"
                    Row {
                        x: 12; anchors.verticalCenter: parent.verticalCenter
                        spacing: 12
                        Icon { name: modelData[2]; size: 18; color: st.page === modelData[0] ? Theme.accent : Theme.text2 }
                        Txt { text: modelData[1]; font.pixelSize: Theme.tSm; font.weight: Font.Medium }
                    }
                    MouseArea { anchors.fill: parent; onClicked: st.page = modelData[0] }
                }
            }
        }
    }

    Item {
        x: side.width
        width: parent.width - side.width
        height: parent.height
        Loader { anchors.fill: parent; active: st.page === "tablet"; source: "../screens/Tablet.qml" }
        Loader { anchors.fill: parent; active: st.page === "account"; source: "../screens/Settings.qml" }

        Screen {
            anchors.fill: parent
            visible: st.page === "scenes"
            gap: Theme.s4
            ScreenHead { title: "Scenes" }
            Txt { width: parent.width; color: Theme.text2; text: "A scene sets up the whole tablet in one tap: which app is on screen, brightness, alerts and lock. Add your own as JSON in /etc/orbit/scenes.d." }
            Repeater {
                model: Sys.scenes
                Card {
                    required property var modelData
                    width: parent.width
                    height: 70
                    border.color: Sys.scene === modelData.id ? Theme.accent : Theme.line
                    RowLayout {
                        anchors.fill: parent
                        anchors.margins: 14
                        spacing: 14
                        Rectangle { width: 42; height: 42; radius: 12; color: modelData.color; Icon { anchors.centerIn: parent; name: modelData.icon; color: "#ffffff" } }
                        Column {
                            Layout.fillWidth: true
                            Txt { text: modelData.name; font.weight: Font.DemiBold }
                            Txt { text: (modelData.sub || "") + " · brightness " + modelData.brightness + "%" + (modelData.dnd ? " · quiet" : "") + (modelData.kiosk ? " · locked to app" : ""); color: Theme.text2; font.pixelSize: Theme.tXs }
                        }
                        Btn { small: true; kind: Sys.scene === modelData.id ? "" : "primary"; text: Sys.scene === modelData.id ? "Active" : "Switch"; onClicked: Sys.setScene(modelData.id) }
                    }
                }
            }
        }

        Screen {
            anchors.fill: parent
            visible: st.page === "security"
            gap: Theme.s4
            ScreenHead { title: "Lock & PIN" }
            SectionHead { title: "Auto-lock" }
            Row {
                spacing: 8
                Repeater { model: [[0, "Never"], [2, "2 min"], [5, "5 min"], [10, "10 min"], [30, "30 min"]]; Chip { required property var modelData; text: modelData[1]; checked: Sys.autoLockMin === modelData[0]; onClicked: Sys.setAutoLock(modelData[0]) } }
            }
            Txt { width: parent.width; text: "Conference room, Front desk and Day-of scenes never auto-lock. With a PIN, leaving those scenes' app asks for it."; color: Theme.text3; font.pixelSize: Theme.tXs }
            SectionHead { title: "PIN" }
            Txt { text: Sys.pin ? "A PIN is set." : "No PIN — swipe up unlocks."; color: Theme.text2 }
            Row {
                spacing: 10
                Input { id: pinIn; width: 200; echoMode: TextInput.Password; inputMethodHints: Qt.ImhDigitsOnly; maximumLength: 8; placeholderText: "4–8 digits" }
                Btn { kind: "primary"; text: Sys.pin ? "Change PIN" : "Set PIN"; enabled: /^\d{4,8}$/.test(pinIn.text); onClicked: { Sys.setPin(pinIn.text); pinIn.text = ""; Store.toast("success", "PIN set"); } }
                Btn { visible: !!Sys.pin; kind: "danger"; text: "Remove"; onClicked: { Sys.setPin(""); Store.toast("info", "PIN removed"); } }
            }
            Btn { icon: "approvals"; text: "Lock now"; onClicked: Sys.lock() }
        }

        Screen {
            anchors.fill: parent
            visible: st.page === "gestures"
            gap: Theme.s4
            ScreenHead { title: "Gestures & keyboard" }
            Repeater {
                model: [
                    ["Swipe up from the bottom edge", "Go home"],
                    ["Swipe up and hold, or a long swipe up", "Recent apps — swipe a card up to close it"],
                    ["Swipe right from the left edge", "Back"],
                    ["Swipe down from the top (or tap the status bar)", "Notifications and quick settings"],
                    ["Swipe up on the lock screen", "Unlock (PIN if set)"],
                    ["Tap the night clock", "Wake to the Work scene"]
                ]
                Card {
                    required property var modelData
                    width: parent.width
                    height: 60
                    Column { x: 16; anchors.verticalCenter: parent.verticalCenter; Txt { text: modelData[0]; font.weight: Font.Medium } Txt { text: modelData[1]; color: Theme.text2; font.pixelSize: Theme.tSm } }
                }
            }
            SectionHead { title: "Keyboard" }
            Txt { width: parent.width; color: Theme.text2; text: "Orbit's keyboard opens for any text field. ⇧ once for a capital, twice for caps lock; 123 and #+= for numbers and symbols; hold ⌫ to delete quickly; ⌄ hides it. Number fields get a number pad." }
            Field { label: "Try it"; Input { placeholderText: "Type here" } }
        }

        Screen {
            anchors.fill: parent
            visible: st.page === "apps"
            gap: Theme.s4
            ScreenHead { title: "Apps" }
            Txt { width: parent.width; color: Theme.text2; text: "Built-in apps and your own. Add an app with a JSON file in /etc/orbit/apps.d — kinds: \"web\" (a URL in its own window), \"command\" (sends text to Orbit), \"route\" (a screen of the Orbit app), \"scene\"." }
            Grid {
                columns: 6
                spacing: 10
                Repeater { model: Sys.apps; AppIcon { required property var modelData; app: modelData; onClicked: Sys.open(modelData.id) } }
            }
            Card {
                width: parent.width
                implicitHeight: ex.implicitHeight + 28
                Txt { id: ex; x: 14; y: 14; width: parent.width - 28; font.family: Theme.mono; font.pixelSize: Theme.tXs; color: Theme.text2
                      text: '{ "id": "checkin", "name": "Check-in", "icon": "user", "color": "#0ea5e9",\n  "kind": "web", "url": "https://example.com/checkin" }\n\n{ "id": "standup", "name": "Stand-up", "icon": "spark", "color": "#9b6bff",\n  "kind": "command", "text": "Summarise today for the team stand-up" }' }
            }
        }
    }
}
