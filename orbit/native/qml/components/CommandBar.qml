import QtQuick
import QtQuick.Controls.Basic
import Orbit

// "Ask Orbit, or tell it what to do": a capsule with the blue dot, like the assistant's input.
// While focused: starters and the last few commands in a flat card below.
Item {
    id: cb
    implicitHeight: 48
    height: 48
    readonly property var suggestions: [
        { label: "Remind me…", text: "Remind me to " },
        { label: "What’s blocked on…", text: "What’s blocked on " },
        { label: "Draft WhatsApp to…", text: "Draft a WhatsApp to " },
        { label: "Run a simulation of…", text: "Run a simulation of " }
    ]
    readonly property var recent: Store.commands.slice(0, 3)
    readonly property bool hasText: input.text.trim() !== ""

    function submit() {
        var t = input.text.trim();
        if (!t) return;
        input.text = "";
        input.focus = false;
        Store.ask(t);
    }

    Rectangle {
        id: bar
        anchors.fill: parent
        radius: height / 2
        color: Theme.surface
        border.width: input.activeFocus ? 1.5 : 1
        border.color: input.activeFocus ? Theme.accent : Theme.line2
        Dot { id: lead; tone: "accent"; size: 9; x: 20; anchors.verticalCenter: parent.verticalCenter }
        TextField {
            id: input
            anchors.left: lead.right
            anchors.leftMargin: 12
            anchors.right: send.left
            anchors.rightMargin: 8
            anchors.verticalCenter: parent.verticalCenter
            height: parent.height
            placeholderText: "Ask Orbit, or tell it what to do"
            placeholderTextColor: Theme.text3
            color: Theme.text
            font.family: Theme.sans
            font.pixelSize: 16
            background: null
            leftPadding: 0
            inputMethodHints: Qt.ImhNoPredictiveText
            onAccepted: cb.submit()
            Keys.onEscapePressed: focus = false
        }
        Rectangle {
            id: send
            width: 36; height: 36; radius: 18
            anchors.right: parent.right
            anchors.rightMargin: 6
            anchors.verticalCenter: parent.verticalCenter
            color: cb.hasText ? Theme.strong : Theme.surface2
            Behavior on color { ColorAnimation { duration: Theme.fast } }
            Icon { anchors.centerIn: parent; name: "send"; size: 17; stroke: 2.2; color: cb.hasText ? Theme.strongInk : Theme.text3 }
            Press { enabled: cb.hasText; onClicked: cb.submit() }
        }
    }

    // Starters + recent commands while focused.
    Card {
        visible: input.activeFocus
        anchors.top: bar.bottom
        anchors.topMargin: 8
        width: parent.width
        height: pop.implicitHeight + 32
        border.color: Theme.line2
        Column {
            id: pop
            x: 16; y: 16
            width: parent.width - 32
            spacing: 10
            MonoLabel { text: "Start with" }
            Flow {
                width: parent.width
                spacing: Theme.s2
                Repeater {
                    model: cb.suggestions
                    Chip {
                        required property var modelData
                        text: modelData.label
                        implicitHeight: 36
                        onClicked: { input.text = modelData.text; input.cursorPosition = input.text.length; input.forceActiveFocus(); }
                    }
                }
            }
            MonoLabel { visible: cb.recent.length > 0; text: "Recent"; topPadding: 4 }
            Repeater {
                model: cb.recent
                Item {
                    required property var modelData
                    width: pop.width
                    height: 40
                    Row {
                        anchors.verticalCenter: parent.verticalCenter
                        spacing: 12
                        Dot { tone: ""; size: 6; anchors.verticalCenter: parent.verticalCenter }
                        Txt { text: modelData.text; lines: 1; width: pop.width - 20; color: Theme.text2; font.pixelSize: Theme.tSm + 1; anchors.verticalCenter: parent.verticalCenter }
                    }
                    MouseArea { anchors.fill: parent; onClicked: { input.focus = false; Store.go("/commands/" + modelData.id); } }
                }
            }
        }
    }
}
