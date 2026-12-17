import QtQuick
import QtQuick.VirtualKeyboard

// Qt Virtual Keyboard; the window content shrinks above it while it is shown.
InputPanel {
    id: panel
    width: parent ? parent.width : 0
    readonly property real shownHeight: active ? height : 0
    y: 0
}
