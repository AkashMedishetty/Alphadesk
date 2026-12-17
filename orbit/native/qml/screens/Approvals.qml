import QtQuick
import QtQuick.Layouts
import Orbit
import "../js/labels.js" as L
import "../js/time.js" as T

// Approvals: pending / history list; with an id, the review (side by side when wide, a list →
// review flow when narrow).
Item {
    id: s
    property string itemId: ""
    property string tab: "pending"
    readonly property var pending: Store.pendingApprovals
    readonly property var history: Store.approvals.filter(function (a) { return a.state !== "pending"; }).slice(0, 100)
    readonly property var list: tab === "pending" ? pending : history
    readonly property var selected: itemId ? Store.approvals_[itemId] : undefined
    readonly property bool split: itemId !== "" && width >= 760

    Screen {
        id: master
        visible: s.itemId === "" || s.split
        width: s.split ? Math.max(340, s.width * 0.42) : s.width
        height: s.height
        pad: s.split ? Theme.s6 : (width >= 640 ? Theme.s7 : Theme.s4)
        gap: Theme.s4
        ScreenHead { title: "Approvals" }
        Txt { width: parent.width; text: "Orbit prepares. You decide. Nothing goes out until you approve it."; color: Theme.text2 }
        Row {
            spacing: Theme.s2
            Chip { text: "Pending"; badge: s.pending.length; checked: s.tab === "pending"; onClicked: s.tab = "pending" }
            Chip { text: "History"; checked: s.tab === "history"; onClicked: s.tab = "history" }
        }
        Card {
            visible: s.list.length > 0
            width: parent.width
            implicitHeight: lc.implicitHeight
            Column {
                id: lc
                width: parent.width
                Repeater {
                    model: s.list
                    Row1 {
                        id: arow
                        required property var modelData
                        required property int index
                        last: index === s.list.length - 1
                        readonly property bool sel: modelData.id === s.itemId
                        onClicked: Store.go("/approvals/" + modelData.id, s.itemId !== "")
                        Rectangle {
                            Layout.alignment: Qt.AlignTop
                            width: 36; height: 36; radius: 18; color: arow.sel ? Theme.strong : Theme.strongSoft
                            Icon { anchors.centerIn: parent; name: L.APPROVAL_ICON[modelData.kind] || "approvals"; size: 18; color: arow.sel ? Theme.strongInk : Theme.strong }
                        }
                        Column {
                            Layout.fillWidth: true
                            spacing: 3
                            Txt { width: parent.width; text: modelData.title; lines: 1; font.weight: Font.Medium; color: arow.sel ? Theme.strong : Theme.text }
                            Txt { width: parent.width; text: modelData.editableText || modelData.summary; lines: 2; color: Theme.text2; font.pixelSize: Theme.tSm }
                        }
                        Column {
                            Layout.alignment: Qt.AlignTop
                            spacing: 6
                            MonoLabel { anchors.right: parent.right; text: T.relative(modelData.createdAt, Store.now) }
                            Pill { anchors.right: parent.right; visible: modelData.state !== "pending"; text: modelData.state; tone: L.APPROVAL_STATE_TONE[modelData.state] || "" }
                        }
                    }
                }
            }
        }
        Empty { visible: !s.list.length; icon: "approvals"; text: s.tab === "pending" ? "You’re all caught up." : "No decisions yet." }
    }

    Rectangle { visible: s.split; x: master.width; y: Theme.s5; width: 1; height: s.height - 2 * Theme.s5; color: Theme.line }

    Screen {
        visible: s.itemId !== ""
        x: s.split ? master.width + 1 : 0
        width: s.width - x
        height: s.height
        pad: s.split ? Theme.s6 : (width >= 640 ? Theme.s7 : Theme.s5)
        BackHead { visible: !s.split; title: "Approval"; fallback: "/approvals" }
        Loader {
            width: parent.width
            active: !!s.selected
            sourceComponent: Component { ApprovalCard { approval: s.selected; mode: "full" } }
        }
        Empty { visible: !s.selected; bare: true; text: "This approval no longer exists." }
        Btn { visible: s.split; kind: "ghost"; small: true; icon: "x"; text: "Close"; onClicked: Store.go("/approvals", true) }
    }
}
