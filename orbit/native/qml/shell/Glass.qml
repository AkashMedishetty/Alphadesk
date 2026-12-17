import QtQuick
import Orbit

// Translucent widget card over the wallpaper.
Rectangle {
    radius: 18
    color: Qt.rgba(1, 1, 1, 0.06)
    border.width: 1
    border.color: Qt.rgba(1, 1, 1, 0.09)
    Rectangle { anchors.fill: parent; radius: parent.radius; color: "#0a0c14"; opacity: 0.35; z: -1 }
}
