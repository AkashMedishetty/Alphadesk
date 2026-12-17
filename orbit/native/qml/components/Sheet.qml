import QtQuick
import QtQuick.Controls.Basic
import Orbit

// Modal sheet: right-hand side panel (side) or centered dialog. Closes on overlay tap / Back.
Item {
    id: sh
    property string title: ""
    property bool side: false
    property Component header: null
    default property alias content: body.data
    signal closed()
    anchors.fill: parent
    z: 50
    Rectangle { anchors.fill: parent; color: Theme.overlay; MouseArea { anchors.fill: parent; onClicked: sh.closed() } }
    Rectangle {
        id: panel
        color: Theme.surface
        border.width: 1
        border.color: Theme.line2
        radius: sh.side ? 0 : Theme.rLg
        width: sh.side ? Math.min(560, sh.width * 0.62) : Math.min(520, sh.width - 48)
        height: sh.side ? sh.height : Math.min(sh.height - 48, headRow.height + flick.contentHeight + 24)
        anchors.right: sh.side ? parent.right : undefined
        anchors.centerIn: sh.side ? undefined : parent
        MouseArea { anchors.fill: parent } // swallow taps
        Item {
            id: headRow
            x: Theme.s5
            y: Theme.s4
            width: panel.width - 2 * Theme.s5
            height: Math.max(44, headLoader.item ? headLoader.item.implicitHeight : titleTxt.implicitHeight)
            Txt { id: titleTxt; visible: !sh.header; text: sh.title; font.pixelSize: Theme.tMd; font.weight: Font.DemiBold; anchors.verticalCenter: parent.verticalCenter; width: parent.width - 52; lines: 2 }
            Loader { id: headLoader; sourceComponent: sh.header; width: parent.width - 52 }
            Btn { kind: "ghost"; icon: "x"; anchors.right: parent.right; anchors.top: parent.top; onClicked: sh.closed() }
        }
        Flickable {
            id: flick
            anchors.top: headRow.bottom
            anchors.topMargin: Theme.s3
            anchors.bottom: parent.bottom
            width: panel.width
            clip: true
            contentHeight: body.implicitHeight + Theme.s6
            boundsBehavior: Flickable.StopAtBounds
            ScrollIndicator.vertical: ScrollIndicator { }
            Column {
                id: body
                x: Theme.s5
                width: panel.width - 2 * Theme.s5
                spacing: Theme.s4
            }
        }
    }
}
