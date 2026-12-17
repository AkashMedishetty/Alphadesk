import QtQuick
import Orbit

// Calm entrance: content rises 14 px and settles while fading in, after `delay` ms.
// Call play() (e.g. when a screen appears); `from` sets the travel.
Item {
    id: rv
    property int delay: 0
    property real from: 14
    default property alias content: inner.data
    implicitWidth: inner.childrenRect.width
    implicitHeight: inner.childrenRect.height
    function play() { inner.opacity = 0; tr.y = rv.from; seq.restart(); }
    Item {
        id: inner
        width: rv.width
        height: rv.height
        transform: Translate { id: tr }
    }
    SequentialAnimation {
        id: seq
        PauseAnimation { duration: rv.delay }
        ParallelAnimation {
            NumberAnimation { target: inner; property: "opacity"; to: 1; duration: 420; easing.type: Easing.OutQuint }
            NumberAnimation { target: tr; property: "y"; to: 0; duration: 520; easing.type: Easing.OutQuint }
        }
    }
}
