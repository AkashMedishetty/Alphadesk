import QtQuick
import QtQuick.Controls.Basic
import Orbit

// Modal sheet: a right-hand panel (side) or a centred dialog, flat on the warm ground with a
// hairline. Settles in from the edge. Closes on overlay tap / Back. Narrow: the panel fills the width.
Item {
    id: sh
    property string title: ""
    property bool side: false
    property Component header: null
    default property alias content: body.data
    signal closed()
    anchors.fill: parent
    z: 50
    readonly property bool narrow: width < 640
    onVisibleChanged: if (visible) enter.restart()

    Rectangle { anchors.fill: parent; color: Theme.overlay; MouseArea { anchors.fill: parent; onClicked: sh.closed() } }
    Rectangle {
        id: panel
        color: Theme.bg
        border.width: 1
        border.color: Theme.line2
        radius: sh.side ? (sh.narrow ? 0 : Theme.rXl) : Theme.rXl
        width: sh.side ? (sh.narrow ? sh.width : Math.min(560, sh.width * 0.62)) : Math.min(520, sh.width - 32)
        height: sh.side ? sh.height + (sh.narrow ? 0 : 2 * Theme.rXl) : Math.min(sh.height - 32, headRow.height + flick.contentHeight + Theme.s4 + Theme.s3)
        x: sh.side ? sh.width - width + (sh.narrow ? 0 : Theme.rXl) : (sh.width - width) / 2
        y: sh.side ? (sh.narrow ? 0 : -Theme.rXl) : (sh.height - height) / 2
        transform: Translate { id: slide }
        MouseArea { anchors.fill: parent } // swallow taps
        Item {
            id: inner
            y: sh.side && !sh.narrow ? Theme.rXl : 0
            width: panel.width - (sh.side && !sh.narrow ? Theme.rXl : 0)
            height: panel.height - (sh.side && !sh.narrow ? 2 * Theme.rXl : 0)
            Item {
                id: headRow
                x: Theme.s6
                y: Theme.s5
                width: inner.width - 2 * Theme.s6 + 8
                height: Math.max(44, headLoader.item ? headLoader.item.implicitHeight : titleTxt.implicitHeight)
                Txt { id: titleTxt; visible: !sh.header; text: sh.title; font.pixelSize: Theme.tLg; font.weight: Font.Medium; font.letterSpacing: -0.4; anchors.verticalCenter: parent.verticalCenter; width: parent.width - 52; lines: 2 }
                Loader { id: headLoader; sourceComponent: sh.header; width: parent.width - 52 }
                Btn { kind: "ghost"; icon: "x"; anchors.right: parent.right; anchors.top: parent.top; onClicked: sh.closed() }
            }
            Flickable {
                id: flick
                anchors.top: headRow.bottom
                anchors.topMargin: Theme.s3
                anchors.bottom: parent.bottom
                width: inner.width
                clip: true
                contentHeight: body.implicitHeight + Theme.s6
                boundsBehavior: Flickable.StopAtBounds
                ScrollIndicator.vertical: ScrollIndicator { }
                Column {
                    id: body
                    x: Theme.s6
                    width: inner.width - 2 * Theme.s6
                    spacing: Theme.s4
                }
            }
        }
    }
    ParallelAnimation {
        id: enter
        NumberAnimation { target: slide; property: sh.side ? "x" : "y"; from: sh.side ? 60 : 24; to: 0; duration: Theme.slow; easing.type: Easing.OutQuint }
        NumberAnimation { target: panel; property: "opacity"; from: 0; to: 1; duration: Theme.med; easing.type: Easing.OutQuint }
    }
}
