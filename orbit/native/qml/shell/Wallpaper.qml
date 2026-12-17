import QtQuick
import Orbit

// The ground: flat warm white (day) or night ink. No gradients (brand rule).
Rectangle {
    property real dim: 0
    color: Theme.bg
    Rectangle { anchors.fill: parent; color: "black"; opacity: parent.dim }
}
