import QtQuick
import QtQuick.Controls.Basic
import Orbit

// Multi-line input: a flat surface card with a hairline; focus draws it in electric blue.
TextArea {
    id: f
    property int rows: 4
    implicitHeight: Math.max(rows * 22 + 24, contentHeight + 24)
    padding: 12
    leftPadding: 16
    rightPadding: 16
    font.pixelSize: 16
    font.family: Theme.sans
    color: Theme.text
    wrapMode: TextEdit.Wrap
    placeholderTextColor: Theme.text3
    selectionColor: Theme.accentSoft
    selectedTextColor: Theme.text
    background: Rectangle {
        radius: Theme.r
        color: Theme.surface
        border.width: f.activeFocus ? 1.5 : 1
        border.color: f.activeFocus ? Theme.accent : Theme.line2
    }
}
