import QtQuick
import QtQuick.Controls.Basic
import Orbit

// textarea.input
TextArea {
    id: f
    property int rows: 4
    implicitHeight: Math.max(rows * 22 + 22, contentHeight + 22)
    padding: 11
    leftPadding: 14
    rightPadding: 14
    font.pixelSize: 16
    color: Theme.text
    wrapMode: TextEdit.Wrap
    placeholderTextColor: Theme.text3
    selectionColor: Theme.accentSoft
    selectedTextColor: Theme.text
    background: Rectangle {
        radius: 14
        color: Theme.surface
        border.width: f.activeFocus ? 1.5 : 1
        border.color: f.activeFocus ? Theme.accent : Theme.line2
    }
}
