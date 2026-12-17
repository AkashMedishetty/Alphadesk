import QtQuick
import QtQuick.Layouts
import Orbit

// .row inside a .card.list: min 56 px, 12/16 padding, hairline between rows. Children go in a
// RowLayout (use Layout.fillWidth for the growing column).
Item {
    id: r
    property bool last: false
    property bool tappable: true
    property int padV: Theme.s3
    property int padH: Theme.s4
    property int minH: 56
    property int gap: Theme.s3
    property color bgColor: "transparent"
    default property alias content: box.data
    signal clicked()
    width: parent ? parent.width : 0
    implicitHeight: Math.max(minH, box.implicitHeight + 2 * padV)
    Rectangle { anchors.fill: parent; color: r.bgColor; visible: r.bgColor.a > 0 }
    RowLayout {
        id: box
        x: r.padH
        width: r.width - 2 * r.padH
        anchors.verticalCenter: parent.verticalCenter
        spacing: r.gap
    }
    Press { enabled: r.tappable && r.enabled; target: box; pressedScale: 0.985; onClicked: r.clicked(); z: -1 }
    Rectangle { visible: !r.last; anchors.bottom: parent.bottom; x: r.padH; width: parent.width - 2 * r.padH; height: 1; color: Theme.line }
}
