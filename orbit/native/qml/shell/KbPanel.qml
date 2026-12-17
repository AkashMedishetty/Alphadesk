import QtQuick
import Orbit

// One keyboard panel (docked / floating = one panel; split = a left and a right half). See Keyboard.qml.
Rectangle {
    id: pnl
    property Item kb
    property bool isRight: false
    property bool splitHalf: false
    property real slots: kb.page === "pad" ? 3 : splitHalf ? 5.4 : 10
    readonly property real unit: (width - 16 - (slots - 1) * kb.gap) / slots
    height: kb.panelH
    radius: kb.effMode === "docked" ? 0 : Theme.rXl
    color: Theme.bg2
    border.width: kb.effMode === "docked" ? 0 : 1
    border.color: Theme.line
    Rectangle { visible: kb.effMode === "docked"; width: parent.width; height: 1; color: Theme.line }
    MouseArea { anchors.fill: parent } // keep taps on the keyboard

    // grip + modes + hide
    Item {
        id: bar
        width: parent.width
        height: kb.barH
        Rectangle { anchors.centerIn: parent; width: 44; height: 5; radius: 2.5; color: Theme.line2 }
        MouseArea {
            anchors.centerIn: parent
            width: 140; height: kb.barH
            property real sx: 0
            property real sy: 0
            property real h0: 0
            onPressed: function (e) { var p = mapToItem(kb, e.x, e.y); sx = p.x; sy = p.y; h0 = kb.keyH; }
            onPositionChanged: function (e) {
                var p = mapToItem(kb, e.x, e.y);
                if (kb.effMode === "float") {
                    kb.fx = Math.max(0, Math.min(kb.width - pnl.width, pnl.x + p.x - sx));
                    kb.fy = Math.max(30, Math.min(kb.height - pnl.height, pnl.y + p.y - sy));
                    sx = p.x; sy = p.y;
                } else {
                    kb.keyH = Math.max(38, Math.min(66, h0 - (p.y - sy) / kb.rowsOf.length));
                }
            }
            onReleased: Native.save("kbsize", String(Math.round(kb.keyH)))
        }
        Row {
            visible: !pnl.splitHalf || !pnl.isRight
            x: 10
            anchors.verticalCenter: parent.verticalCenter
            spacing: 4
            Repeater {
                model: Sys.portrait ? ["docked", "float"] : ["docked", "split", "float"]
                Rectangle {
                    required property string modelData
                    width: 30; height: 22; radius: 11
                    color: kb.effMode === modelData ? Theme.strong : "transparent"
                    Row { // tiny pictogram: a bar, two bars, a small block
                        anchors.centerIn: parent
                        spacing: 2
                        Repeater {
                            model: modelData === "split" ? 2 : 1
                            Rectangle { width: modelData === "float" ? 7 : modelData === "split" ? 5 : 12; height: modelData === "float" ? 6 : 4; radius: 1.5; color: kb.effMode === parent.parent.modelData ? Theme.strongInk : Theme.text2 }
                        }
                    }
                    MouseArea { anchors.fill: parent; anchors.margins: -4; onClicked: kb.setMode(parent.modelData) }
                }
            }
        }
        Item {
            visible: !pnl.splitHalf || pnl.isRight
            anchors.right: parent.right
            anchors.rightMargin: 8
            width: 34; height: kb.barH
            Icon { anchors.centerIn: parent; name: "down"; size: 18; color: Theme.text2 }
            MouseArea { anchors.fill: parent; onClicked: if (kb.target) kb.target.focus = false }
        }
    }

    Column {
        y: kb.barH + 4
        anchors.horizontalCenter: parent.horizontalCenter
        spacing: 7
        Repeater {
            model: kb.rowsOf
            Row {
                required property var modelData
                readonly property var keys: pnl.splitHalf ? kb.half(modelData, pnl.isRight) : modelData
                anchors.horizontalCenter: parent.horizontalCenter
                spacing: kb.gap
                Repeater {
                    model: parent.keys
                    Key {
                        required property string modelData
                        label: modelData
                        unit: pnl.unit
                        wide: kb.page === "pad" ? 1 : kb.units(modelData)
                        height: kb.keyH
                        upper: kb.upper
                        caps: kb.caps
                        enterLabel: kb.multiline ? "↵" : "Go"
                        onTapped: kb.press(modelData)
                    }
                }
            }
        }
    }
}
