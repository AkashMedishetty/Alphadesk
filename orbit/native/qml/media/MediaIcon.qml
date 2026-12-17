import QtQuick
import Orbit
import "../js/mediaicons.js" as MI

// A stroke icon from the media set (js/mediaicons.js), falling back to the shared set.
Image {
    property string name: "dot"
    property color color: Theme.text2
    property int size: 20
    property real stroke: 2
    width: size
    height: size
    sourceSize.width: size
    sourceSize.height: size
    source: MI.url(name, color, stroke)
    smooth: true
    cache: true
}
