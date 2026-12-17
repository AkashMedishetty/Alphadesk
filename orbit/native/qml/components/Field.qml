import QtQuick
import Orbit

// .field: label, the control (children, full width), optional hint.
Column {
    id: f
    property string label: ""
    property string hint: ""
    default property alias content: slot.data
    width: parent ? parent.width : 0
    spacing: 6
    Txt { text: f.label; color: Theme.text2; font.pixelSize: Theme.tXs; font.weight: Font.DemiBold }
    Column {
        id: slot
        width: f.width
        onChildrenChanged: { for (var i = 0; i < children.length; i++) children[i].width = Qt.binding(function () { return slot.width; }); }
    }
    Txt { visible: f.hint !== ""; text: f.hint; color: Theme.text3; font.pixelSize: Theme.tXs; width: f.width }
}
