import QtQuick
import QtQuick.Controls.Basic
import Orbit

// .input
TextField {
    id: f
    property bool monoFont: false
    implicitHeight: 46
    leftPadding: 14
    rightPadding: 14
    font.pixelSize: 16
    font.family: monoFont ? Theme.mono : Qt.application.font.family
    color: Theme.text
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
