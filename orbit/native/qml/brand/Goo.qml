import QtQuick
import Orbit

// Goo: dots and capsules that melt together and split apart (the brand's pills, circles and dots).
// `shapes` = [{x1, y1, x2, y2, r}] in item pixels (a dot has x1 = x2, y1 = y2); up to five.
// Flat colour with a crisp edge. On the software renderer it draws the shapes without merging.
Item {
    id: g
    property var shapes: []
    property real smooth: 18
    property color color: Theme.strong

    function v(i) { var s = shapes[i]; return s ? Qt.vector4d(s.x1, s.y1, s.x2, s.y2) : Qt.vector4d(-1e4, -1e4, -1e4, -1e4); }
    function rad(i) { var s = shapes[i]; return s ? s.r : 0; }

    Loader {
        anchors.fill: parent
        active: Native.gpu && Native.env("ORBIT_NO_GOO") !== "1"
        sourceComponent: Component {
            ShaderEffect {
                property size size: Qt.size(width, height)
                property vector4d s0: g.v(0)
                property vector4d s1: g.v(1)
                property vector4d s2: g.v(2)
                property vector4d s3: g.v(3)
                property vector4d s4: g.v(4)
                property vector4d radii: Qt.vector4d(g.rad(0), g.rad(1), g.rad(2), g.rad(3))
                property real r4: g.rad(4)
                property real k: g.smooth
                property real count: Math.min(5, g.shapes.length)
                property color color: g.color
                fragmentShader: "qrc:/Orbit/shaders/goo.frag.qsb"
            }
        }
    }
    Repeater {
        model: Native.gpu && Native.env("ORBIT_NO_GOO") !== "1" ? [] : g.shapes
        Rectangle {
            required property var modelData
            readonly property real len: Math.sqrt(Math.pow(modelData.x2 - modelData.x1, 2) + Math.pow(modelData.y2 - modelData.y1, 2))
            x: (modelData.x1 + modelData.x2) / 2 - (len / 2 + modelData.r)
            y: (modelData.y1 + modelData.y2) / 2 - modelData.r
            width: len + 2 * modelData.r
            height: 2 * modelData.r
            radius: modelData.r
            rotation: Math.atan2(modelData.y2 - modelData.y1, modelData.x2 - modelData.x1) * 180 / Math.PI
            color: g.color
            antialiasing: true
        }
    }
}
