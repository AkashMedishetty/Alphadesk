import QtQuick
import QtQuick.Controls.Basic
import Orbit

// Compact touch picker (day / hour / minute): `entries` options labelled by `display(i)`.
// A capsule like Input; the list drops as a flat card with the chosen row in violet + a blue dot.
ComboBox {
    id: p
    property int entries: 0
    property var display: function (i) { return String(i); }
    property alias pick: p.currentIndex
    implicitHeight: 46
    height: 46
    model: { var a = []; for (var i = 0; i < entries; i++) a.push(display(i)); return a; }
    font.family: Theme.sans
    font.pixelSize: 15

    background: Rectangle {
        radius: height / 2
        color: Theme.surface
        border.width: p.visualFocus || p.popup.visible ? 1.5 : 1
        border.color: p.visualFocus || p.popup.visible ? Theme.accent : Theme.line2
    }
    contentItem: Txt {
        leftPadding: 18
        rightPadding: 30
        text: p.displayText
        lines: 1
        font.pixelSize: 15
        verticalAlignment: Text.AlignVCenter
    }
    indicator: Icon {
        x: p.width - width - 14
        anchors.verticalCenter: parent.verticalCenter
        name: "down"; size: 15; color: Theme.text3
    }
    delegate: ItemDelegate {
        id: d
        required property var modelData
        required property int index
        width: ListView.view ? ListView.view.width : p.width
        height: 42
        background: Rectangle { color: d.down ? Theme.surface2 : "transparent" }
        contentItem: Row {
            spacing: 10
            leftPadding: 6
            Rectangle { width: 6; height: 6; radius: 3; color: Theme.accent; visible: p.currentIndex === d.index; anchors.verticalCenter: parent.verticalCenter }
            Txt {
                text: d.modelData
                anchors.verticalCenter: parent.verticalCenter
                color: p.currentIndex === d.index ? Theme.strong : Theme.text
                font.pixelSize: 15
                font.weight: p.currentIndex === d.index ? Font.Medium : Font.Normal
            }
        }
    }
    popup: Popup {
        y: p.height + 6
        width: Math.max(p.width, 150)
        implicitHeight: Math.min(contentItem.implicitHeight + 12, 300)
        padding: 6
        contentItem: ListView {
            clip: true
            implicitHeight: contentHeight
            model: p.popup.visible ? p.delegateModel : null
            currentIndex: p.highlightedIndex
            boundsBehavior: Flickable.StopAtBounds
            ScrollIndicator.vertical: ScrollIndicator { }
        }
        background: Rectangle { radius: Theme.r; color: Theme.surface; border.width: 1; border.color: Theme.line2 }
    }
}
