import QtQuick
import QtQuick.Controls.Basic
import Orbit

// .screen: a vertical scroller with the 32 px tablet padding and a 980 px max width.
Flickable {
    id: s
    property int pad: width >= 640 ? Theme.s7 : Theme.s4
    property int gap: Theme.s6
    default property alias content: col.data
    readonly property real innerWidth: col.width
    clip: true
    contentWidth: width
    contentHeight: col.implicitHeight + pad + Theme.s9
    boundsBehavior: Flickable.StopAtBounds
    flickDeceleration: 2400
    maximumFlickVelocity: 5000
    ScrollIndicator.vertical: ScrollIndicator { }
    Column {
        id: col
        y: s.pad - 8
        x: Math.max(s.pad, (s.width - 980) / 2 + s.pad)
        width: Math.min(980, s.width) - 2 * s.pad
        spacing: s.gap
    }
}
