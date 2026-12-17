import QtQuick
import QtQuick.Controls.Basic
import Orbit

// "Ask Orbit or tell it what to do" (client/src/components/CommandBar.svelte).
Item {
    id: cb
    implicitHeight: 52
    height: 52
    readonly property var suggestions: [
        { label: "Remind me…", text: "Remind me to " },
        { label: "What’s blocked on…", text: "What’s blocked on " },
        { label: "Draft WhatsApp to…", text: "Draft a WhatsApp to " },
        { label: "Run a simulation of…", text: "Run a simulation of " }
    ]
    readonly property var recent: Store.commands.slice(0, 3)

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
        radius: Theme.r
        color: Theme.surface
        border.width: 1
        border.color: input.activeFocus ? Theme.accent : Theme.line2
        Icon { id: lead; name: "spark"; size: 20; color: Theme.accent; x: 16; anchors.verticalCenter: parent.verticalCenter }
        TextField {
            id: input
            anchors.left: lead.right
            anchors.leftMargin: 10
            anchors.right: send.left
            anchors.rightMargin: 8
            anchors.verticalCenter: parent.verticalCenter
            height: parent.height
            placeholderText: "Ask Orbit or tell it what to do"
            placeholderTextColor: Theme.text3
            color: Theme.text
            font.pixelSize: 16
            background: null
            leftPadding: 0
            inputMethodHints: Qt.ImhNoPredictiveText
            onAccepted: cb.submit()
            Keys.onEscapePressed: focus = false
        }
        Rectangle {
            id: send
            width: 36; height: 36; radius: 10
            anchors.right: parent.right
            anchors.rightMargin: 8
            anchors.verticalCenter: parent.verticalCenter
            color: input.text.trim() ? Theme.accent : Theme.surface3
            Icon { anchors.centerIn: parent; name: "send"; size: 18; stroke: 2.2; color: input.text.trim() ? Theme.accentInk : Theme.text3 }
            Press { enabled: input.text.trim() !== ""; onClicked: cb.submit() }
        }
    }

    // Suggestions + recent commands while focused.
    Rectangle {
        visible: input.activeFocus
        anchors.top: bar.bottom
        anchors.topMargin: 6
        width: parent.width
        height: pop.implicitHeight + 24
        radius: Theme.r
        color: Theme.surface
        border.width: 1
        border.color: Theme.line2
        Column {
            id: pop
            x: 12; y: 12
            width: parent.width - 24
            spacing: 8
            Flow {
                width: parent.width
                spacing: Theme.s2
                Repeater {
                    model: cb.suggestions
                    Chip {
                        required property var modelData
                        text: modelData.label
                        implicitHeight: 38
                        onClicked: { input.text = modelData.text; input.cursorPosition = input.text.length; input.forceActiveFocus(); }
                    }
                }
            }
            Repeater {
                model: cb.recent
                Item {
                    required property var modelData
                    width: pop.width
                    height: 40
                    Row {
                        anchors.verticalCenter: parent.verticalCenter
                        spacing: 10
                        Icon { name: "clock"; size: 16; color: Theme.text3; anchors.verticalCenter: parent.verticalCenter }
                        Txt { text: modelData.text; lines: 1; width: pop.width - 30; color: Theme.text2; font.pixelSize: Theme.tSm; anchors.verticalCenter: parent.verticalCenter }
                    }
                    MouseArea { anchors.fill: parent; onClicked: { input.focus = false; Store.go("/commands/" + modelData.id); } }
                }
            }
        }
    }
}
