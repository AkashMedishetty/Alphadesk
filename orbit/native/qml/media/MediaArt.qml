import QtQuick
import Orbit

// Album art, or (when a track has none) a flat violet square holding the PhE dots.
Rectangle {
    id: a
    property string source: ""
    property int decode: 400
    property color maskColor: "transparent"   // the ground behind: rounds the art's corners
    readonly property bool hasArt: img.status === Image.Ready
    color: Theme.violet
    radius: Math.max(6, width * 0.06)
    Image {
        id: img
        anchors.fill: parent
        visible: a.source !== ""
        source: a.source
        sourceSize.width: a.decode
        sourceSize.height: a.decode
        fillMode: Image.PreserveAspectCrop
        asynchronous: true
        cache: true
    }
    Rectangle {
        visible: a.hasArt && a.maskColor.a > 0
        anchors.fill: parent
        anchors.margins: -a.radius
        radius: a.radius * 2
        color: "transparent"
        border.width: a.radius
        border.color: a.maskColor
    }
    // the three dots of the mark, in its proportions, along the baseline
    Repeater {
        model: [12.75, 276.24, 426.24]
        Rectangle {
            required property real modelData
            visible: !a.hasArt
            readonly property real d: Math.max(4, a.width * 0.075)
            x: a.width * 0.2 + (modelData - 12.75) / 413.49 * a.width * 0.6 - d / 2
            y: a.height * 0.62
            width: d; height: d; radius: d / 2
            color: Theme.blue
        }
    }
}
