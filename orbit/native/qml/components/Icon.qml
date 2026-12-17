import QtQuick
import Orbit
import "../js/icons.js" as I

// 24×24 stroke icon tinted to `color` (client/src/components/Icon.svelte).
Image {
    property string name: "dot"
    property color color: Theme.text2
    property int size: 20
    property real stroke: 2
    width: size
    height: size
    sourceSize.width: size
    sourceSize.height: size
    source: I.url(name, color, stroke)
    smooth: true
    cache: true
    asynchronous: Native.env("ORBIT_ICON_SYNC") !== "1"
}
