import QtQuick
import Orbit

// A form field: label, the control (children, full width), optional hint.
Column {
    id: f
    property string label: ""
    property string hint: ""
    default property alias content: slot.data
    width: parent ? parent.width : 0
    spacing: 7
    Txt { visible: f.label !== ""; text: f.label; color: Theme.text2; font.pixelSize: Theme.tSm; font.weight: Font.Medium; leftPadding: 2 }
    Column {
        id: slot
        width: f.width
        onChildrenChanged: { for (var i = 0; i < children.length; i++) children[i].width = Qt.binding(function () { return slot.width; }); }
    }
    Txt { visible: f.hint !== ""; text: f.hint; color: Theme.text3; font.pixelSize: Theme.tXs + 1; width: f.width; leftPadding: 2 }
}
