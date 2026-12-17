import QtQuick
import Orbit

// Bottom-centre toasts (client/src/components/Toasts.svelte).
Item {
    id: tt
    Column {
        anchors.horizontalCenter: parent.horizontalCenter
        anchors.bottom: parent.bottom
        anchors.bottomMargin: 20
        spacing: 8
        Repeater {
            model: Store.toasts.filter(function (t) { return !Sys.dnd || t.level === "urgent"; })
            Rectangle {
                required property var modelData
                width: Math.min(520, tt.width - 40)
                height: Math.max(48, row.implicitHeight + 16)
                radius: Theme.r
                color: Theme.surface3
                border.width: 1
                border.color: Theme.line2
                Row {
                    id: row
                    x: 14
                    width: parent.width - 20
                    anchors.verticalCenter: parent.verticalCenter
                    spacing: 10
                    Dot { tone: modelData.level === "success" ? "live" : modelData.level === "urgent" ? "urgent" : modelData.level === "warn" ? "warn" : "accent"; anchors.verticalCenter: parent.verticalCenter }
                    Txt { width: parent.width - 18 - (act.visible ? act.width + 10 : 0) - 46; text: modelData.text; lines: 3; font.pixelSize: Theme.tSm; anchors.verticalCenter: parent.verticalCenter }
                    Btn { id: act; visible: !!modelData.action; small: true; kind: "ghost"; text: modelData.action ? modelData.action.label : ""; anchors.verticalCenter: parent.verticalCenter; onClicked: { modelData.action.run(); Store.dismissToast(modelData.id); } }
                    Btn { small: true; kind: "ghost"; icon: "x"; iconSize: 16; anchors.verticalCenter: parent.verticalCenter; onClicked: Store.dismissToast(modelData.id) }
                }
            }
        }
    }
}
