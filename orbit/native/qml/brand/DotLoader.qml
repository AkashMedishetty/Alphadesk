import QtQuick
import Orbit

// Three dots hopping in turn on the beat (the brand's dot-run, as a small working indicator).
Row {
    id: dl
    property color color: Theme.accent
    property int size: 8
    property bool running: visible
    spacing: size * 0.75
    Repeater {
        model: 3
        Rectangle {
            required property int index
            width: dl.size; height: dl.size; radius: dl.size / 2
            color: dl.color
            transform: Translate { id: tr }
            SequentialAnimation {
                running: dl.running
                loops: Animation.Infinite
                PauseAnimation { duration: index * 140 }
                NumberAnimation { target: tr; property: "y"; to: -dl.size * 1.1; duration: 200; easing.type: Easing.OutQuad }
                NumberAnimation { target: tr; property: "y"; to: 0; duration: 260; easing.type: Easing.OutBounce }
                PauseAnimation { duration: (2 - index) * 140 + 300 }
            }
        }
    }
}
