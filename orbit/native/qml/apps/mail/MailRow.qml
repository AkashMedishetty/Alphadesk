import QtQuick
import QtQuick.Layouts
import Orbit
import "../../js/labels.js" as L
import "../../js/time.js" as T

// One line in the Mail list: unread dot, sender, time, subject, one-line preview, triage and
// draft pills, attachment and thread count.
Item {
    id: r
    property var row
    property bool selected: false
    property bool last: false
    signal clicked()
    readonly property bool unread: (row.unread || 0) > 0
    readonly property var draft: row.draftApprovalId ? Store.approvals_[row.draftApprovalId] : undefined
    // (plain flags: a child's `visible` reads false while its parent is hidden, so the pill row must not depend on it)
    readonly property bool showTriage: !!row.triage && row.triage !== "fyi"
    readonly property bool showDraft: !!draft && draft.state === "pending"
    readonly property bool showState: !!row.state
    width: ListView.view ? ListView.view.width : (parent ? parent.width : 0)
    implicitHeight: Math.max(76, col.implicitHeight + 24)

    Rectangle { anchors.fill: parent; color: r.selected ? Theme.surface2 : "transparent" }
    Rectangle { visible: r.selected; width: 3; height: parent.height - 20; radius: 1.5; anchors.verticalCenter: parent.verticalCenter; color: Theme.accent }

    Dot { visible: r.unread; x: 12; y: 20; size: 8; tone: "accent" }

    Column {
        id: col
        x: 28
        y: 12
        width: r.width - 28 - 16
        spacing: 3
        RowLayout {
            width: parent.width
            spacing: 8
            Txt { Layout.fillWidth: true; text: r.row.name; lines: 1; font.weight: r.unread ? Font.DemiBold : Font.Medium; color: Theme.text }
            Icon { visible: (r.row.attachments || 0) > 0; name: "attach"; size: 14; color: Theme.text3 }
            Txt { visible: (r.row.count || 0) > 1; text: r.row.count || ""; font.family: Theme.mono; font.pixelSize: Theme.t2xs; color: Theme.text3 }
            Txt { text: r.row.at ? T.relative(r.row.at, Store.now) : ""; color: r.unread ? Theme.accent : Theme.text3; font.pixelSize: Theme.tXs }
        }
        Txt { width: parent.width; text: r.row.subject || "(no subject)"; lines: 1; font.pixelSize: Theme.tSm + 1; font.weight: r.unread ? Font.Medium : Font.Normal; color: r.unread ? Theme.text : Theme.text2 }
        Txt { width: parent.width; text: r.row.snippet || ""; lines: 1; visible: text !== ""; font.pixelSize: Theme.tSm; color: Theme.text3 }
        Row {
            visible: r.showTriage || r.showDraft || r.showState
            spacing: 6
            topPadding: 3
            Pill { visible: r.showTriage; text: L.TRIAGE_LABEL[r.row.triage] || ""; tone: L.TRIAGE_TONE[r.row.triage] || "" }
            Pill { visible: r.showDraft; text: "Waiting for approval"; tone: "accent"; icon: "spark" }
            Pill { visible: r.showState; text: r.row.state || ""; tone: L.APPROVAL_STATE_TONE[r.row.state] || "" }
        }
    }
    Rectangle { visible: !r.last; anchors.bottom: parent.bottom; x: 28; width: parent.width - 28; height: 1; color: Theme.line }
    MouseArea { anchors.fill: parent; onClicked: r.clicked(); onPressedChanged: col.opacity = pressed ? 0.6 : 1 }
}
