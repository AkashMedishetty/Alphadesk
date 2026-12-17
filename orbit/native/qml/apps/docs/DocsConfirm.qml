import QtQuick
import QtQuick.Layouts
import Orbit

// "Save changes?" before leaving an edited sheet or text file.
Sheet {
    id: c
    property string name: ""
    signal save()
    signal discard()
    title: "Save changes to " + c.name + "?"
    Txt { width: parent.width; text: "Your edits are only on screen until you save them."; color: Theme.text2; font.pixelSize: Theme.tSm }
    RowLayout {
        width: parent.width
        spacing: Theme.s2
        Item { Layout.fillWidth: true }
        Btn { kind: "ghost"; text: "Discard"; onClicked: c.discard() }
        Btn { kind: "primary"; text: "Save"; onClicked: c.save() }
    }
}
