import QtQuick
import QtQuick.Layouts
import QtQuick.Controls.Basic
import Orbit

// System settings: tablet (Wi-Fi, brightness, power), scenes, lock & PIN, gestures & keyboard,
// account/hub, apps. Wide: a sidebar beside the page. Narrow: the list, then the page (Back returns).
Item {
    id: st
    property string page: "tablet"
    readonly property bool narrow: width < 700
    property bool inPage: false          // narrow only: a page is on screen
    function back() { if (narrow && inPage) { inPage = false; return true; } return false; }
    function go(p) { page = p; inPage = true; }
    readonly property var pages: [["tablet", "Tablet & Wi-Fi", "screen"], ["scenes", "Scenes", "play"], ["security", "Lock & PIN", "approvals"], ["gestures", "Gestures & keyboard", "mobile"], ["apps", "Apps", "more"], ["account", "Account & hub", "user"]]
    property string newPin: ""

    // ── the list of pages ──
    Item {
        id: side
        visible: !st.narrow || !st.inPage
        width: st.narrow ? parent.width : 248
        height: parent.height
        Rectangle { visible: !st.narrow; anchors.right: parent.right; y: 20; width: 1; height: parent.height - 40; color: Theme.line }
        Column {
            x: st.narrow ? 20 : 14; y: 18
            width: parent.width - x - (st.narrow ? 20 : 14)
            spacing: 2
            Txt { x: st.narrow ? 0 : 10; text: "Settings"; font.pixelSize: st.narrow ? 34 : Theme.tXl; font.weight: Font.Medium; font.letterSpacing: st.narrow ? -1.1 : -0.6; bottomPadding: 14 }
            Card {
                visible: st.narrow
                width: parent.width
                implicitHeight: navList.implicitHeight
                Column {
                    id: navList
                    width: parent.width
                    Repeater {
                        model: st.narrow ? st.pages : []
                        Row1 {
                            required property var modelData
                            required property int index
                            last: index === st.pages.length - 1
                            onClicked: st.go(modelData[0])
                            Icon { name: modelData[2]; size: 19; color: Theme.strong }
                            Txt { Layout.fillWidth: true; text: modelData[1]; font.weight: Font.Medium }
                            Icon { name: "chevron"; size: 16; color: Theme.text3 }
                        }
                    }
                }
            }
            Repeater {
                model: st.narrow ? [] : st.pages
                Item {
                    id: nav
                    required property var modelData
                    readonly property bool on: st.page === modelData[0]
                    width: parent.width
                    height: 46
                    // the open page: violet label, the blue dot beside it — no pill background
                    Rectangle { visible: nav.on; x: 0; anchors.verticalCenter: parent.verticalCenter; width: 6; height: 6; radius: 3; color: Theme.accent }
                    Row {
                        x: 14; anchors.verticalCenter: parent.verticalCenter
                        spacing: 12
                        Icon { name: nav.modelData[2]; size: 18; color: nav.on ? Theme.strong : Theme.text3; anchors.verticalCenter: parent.verticalCenter }
                        Txt { text: nav.modelData[1]; font.pixelSize: Theme.tSm + 1; font.weight: Font.Medium; color: nav.on ? Theme.strong : Theme.text2; anchors.verticalCenter: parent.verticalCenter }
                    }
                    MouseArea { anchors.fill: parent; onClicked: st.page = nav.modelData[0] }
                }
            }
        }
    }

    // ── narrow: back to the list ──
    Btn {
        id: backBtn
        visible: st.narrow && st.inPage
        x: 8; y: 10
        z: 5
        kind: "ghost"; icon: "back"; iconSize: 22
        onClicked: st.back()
    }

    Item {
        visible: !st.narrow || st.inPage
        x: st.narrow ? 0 : side.width
        y: st.narrow ? 54 : 0
        width: parent.width - x
        height: parent.height - y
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
                    readonly property bool on: Sys.scene === modelData.id
                    height: 76
                    border.color: on ? Theme.strong : Theme.line
                    RowLayout {
                        anchors.fill: parent
                        anchors.leftMargin: 16
                        anchors.rightMargin: 14
                        spacing: 14
                        Rectangle { width: 42; height: 42; radius: 21; color: parent.parent.on ? Theme.strong : Theme.strongSoft; Icon { anchors.centerIn: parent; name: modelData.icon; size: 19; color: parent.parent.parent.on ? Theme.strongInk : Theme.strong } }
                        Column {
                            Layout.fillWidth: true
                            spacing: 4
                            Txt { width: parent.width; text: modelData.name; font.weight: Font.Medium; lines: 1 }
                            MonoLabel { width: parent.width; text: (modelData.sub ? modelData.sub + " · " : "") + modelData.brightness + "%" + (modelData.dnd ? " · quiet" : "") + (modelData.kiosk ? " · locked to app" : "") }
                        }
                        Item {
                            width: Math.max(onPill.width, switchBtn.width); height: 44
                            Pill { id: onPill; visible: parent.parent.parent.on; text: "Active"; tone: "accent"; dot: true; anchors.centerIn: parent }
                            Btn { id: switchBtn; visible: !parent.parent.parent.on; small: true; text: "Switch"; anchors.centerIn: parent; onClicked: Sys.setScene(modelData.id) }
                        }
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
            Flow {
                width: parent.width
                spacing: 8
                Repeater { model: [[0, "Never"], [2, "2 min"], [5, "5 min"], [10, "10 min"], [30, "30 min"]]; Chip { required property var modelData; text: modelData[1]; checked: Sys.autoLockMin === modelData[0]; onClicked: Sys.setAutoLock(modelData[0]) } }
            }
            Txt { width: parent.width; text: "Conference room, Front desk and Day-of scenes never auto-lock. With a PIN, leaving those scenes’ app asks for it."; color: Theme.text2; font.pixelSize: Theme.tSm }
            SectionHead { title: "PIN" }
            Txt { text: Sys.pin ? "A PIN is set." : "No PIN. Swipe up unlocks."; color: Theme.text2 }
            Flow {
                width: parent.width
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
                    height: Math.max(64, gcol.implicitHeight + 24)
                    Column { id: gcol; x: 18; width: parent.width - 36; spacing: 3; anchors.verticalCenter: parent.verticalCenter; Txt { width: parent.width; text: modelData[0]; font.weight: Font.Medium } Txt { width: parent.width; text: modelData[1]; color: Theme.text2; font.pixelSize: Theme.tSm } }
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
                width: parent.width
                columns: Math.max(3, Math.floor(width / 96))
                spacing: 6
                Repeater { model: Sys.apps; AppIcon { required property var modelData; app: modelData; onClicked: Sys.open(modelData.id) } }
            }
            Card {
                width: parent.width
                implicitHeight: ex.implicitHeight + 36
                Txt { id: ex; x: 18; y: 18; width: parent.width - 36; wrapMode: Text.WrapAnywhere; font.family: Theme.mono; font.pixelSize: Theme.tXs; color: Theme.text2
                      text: '{ "id": "checkin", "name": "Check-in", "icon": "user", "color": "#0ea5e9",\n  "kind": "web", "url": "https://example.com/checkin" }\n\n{ "id": "standup", "name": "Stand-up", "icon": "spark", "color": "#9b6bff",\n  "kind": "command", "text": "Summarise today for the team stand-up" }' }
            }
        }
    }
}
