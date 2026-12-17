import QtQuick
import Orbit

// Bottom-centre toasts: flat capsules on the surface with a hairline and the status dot.
Item {
    id: tt
    Column {
        anchors.horizontalCenter: parent.horizontalCenter
        anchors.bottom: parent.bottom
        anchors.bottomMargin: 24
        spacing: 8
        Repeater {
            model: Store.toasts.filter(function (t) { return !Sys.dnd || t.level === "urgent"; })
            Rectangle {
                id: toast
                required property var modelData
                width: Math.min(520, tt.width - 32)
                height: Math.max(52, row.implicitHeight + 16)
                radius: Math.min(height / 2, Theme.rLg)
                color: Theme.surface
                border.width: 1
                border.color: Theme.line2
                Component.onCompleted: arrive.start()
                transform: Translate { id: tr }
                ParallelAnimation {
                    id: arrive
                    NumberAnimation { target: tr; property: "y"; from: 16; to: 0; duration: Theme.slow; easing.type: Easing.OutBack; easing.overshoot: 1.2 }
                    NumberAnimation { target: toast; property: "opacity"; from: 0; to: 1; duration: Theme.med; easing.type: Easing.OutQuint }
                }
                Row {
                    id: row
                    x: 20
                    width: parent.width - 26
                    anchors.verticalCenter: parent.verticalCenter
                    spacing: 12
                    Dot { tone: toast.modelData.level === "success" ? "success" : toast.modelData.level === "urgent" ? "urgent" : toast.modelData.level === "warn" ? "warn" : "accent"; anchors.verticalCenter: parent.verticalCenter }
                    Txt { width: parent.width - 20 - (act.visible ? act.width + 12 : 0) - 46; text: toast.modelData.text; lines: 3; font.pixelSize: Theme.tSm + 1; anchors.verticalCenter: parent.verticalCenter }
                    Btn { id: act; visible: !!toast.modelData.action; small: true; kind: "primary"; text: toast.modelData.action ? toast.modelData.action.label : ""; anchors.verticalCenter: parent.verticalCenter; onClicked: { toast.modelData.action.run(); Store.dismissToast(toast.modelData.id); } }
                    Btn { small: true; kind: "ghost"; icon: "x"; iconSize: 15; anchors.verticalCenter: parent.verticalCenter; onClicked: Store.dismissToast(toast.modelData.id) }
                }
            }
        }
    }
}
