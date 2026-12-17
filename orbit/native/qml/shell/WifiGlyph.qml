import QtQuick
import QtQuick.Shapes
import Orbit

// Wi-Fi as monoline arcs with round caps over a dot (the mark's stroke + dot).
Item {
    id: w
    property int strength: 100
    property color color: Theme.text
    width: 17; height: 13
    readonly property int bars: strength < 0 ? 0 : strength > 66 ? 3 : strength > 33 ? 2 : 1
    Repeater {
        model: 3
        Shape {
            required property int index
            anchors.fill: parent
            opacity: index < w.bars ? 1 : 0.28
            ShapePath {
                strokeColor: w.color; strokeWidth: 1.8; fillColor: "transparent"; capStyle: ShapePath.RoundCap
                PathAngleArc { centerX: 8.5; centerY: 12; radiusX: 3.6 + index * 3.6; radiusY: radiusX; startAngle: -135; sweepAngle: 90 }
            }
        }
    }
    Rectangle { x: 7; y: 10.5; width: 3; height: 3; radius: 1.5; color: w.color }
}
