import QtQuick
import QtQuick.Controls.Basic
import Orbit

// Text input: a capsule on the surface with a hairline; focus draws it in electric blue.
TextField {
    id: f
    property bool monoFont: false
    implicitHeight: 46
    leftPadding: 18
    rightPadding: 18
    font.pixelSize: 16
    font.family: monoFont ? Theme.mono : Theme.sans
    color: Theme.text
    placeholderTextColor: Theme.text3
    selectionColor: Theme.accentSoft
    selectedTextColor: Theme.text
    background: Rectangle {
        radius: height / 2
        color: Theme.surface
        border.width: f.activeFocus ? 1.5 : 1
        border.color: f.activeFocus ? Theme.accent : Theme.line2
    }
}
