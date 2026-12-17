import QtQuick
import QtQuick.Layouts
import QtQuick.Controls.Basic
import Orbit
import "../js/time.js" as T

// Notes: quick local notes (saved on the tablet), with "Send to Orbit" to turn one into work.
// Wide: the list beside the editor. Narrow (portrait split, a small pane): list → editor, Back returns.
Item {
    id: nt
    readonly property bool narrow: width < 640
    property bool editing: false          // narrow only: the editor is on screen
    function back() { if (narrow && editing) { editing = false; editor.focus = false; return true; } return false; }
    property var notes: Store.parse(Native.load("notes")) || []
    property int sel: notes.length ? 0 : -1
    function persist() { Native.save("notes", JSON.stringify(notes)); }
    function add() { notes = [{ id: Date.now(), text: "", at: new Date().toISOString() }].concat(notes); sel = 0; editing = true; persist(); editor.forceActiveFocus(); }
    function update(text) { if (sel < 0) return; var n = notes.slice(); n[sel] = Object.assign({}, n[sel], { text: text, at: new Date().toISOString() }); notes = n; saveTimer.restart(); }
    function remove() { if (sel < 0) return; var n = notes.slice(); n.splice(sel, 1); notes = n; sel = n.length ? 0 : -1; editing = false; persist(); }
    function open(i) { sel = i; editing = true; }
    Timer { id: saveTimer; interval: 800; onTriggered: nt.persist() }

    readonly property bool showList: !narrow || !editing
    readonly property bool showEditor: !narrow || editing

    // ── the list ──
    Item {
        id: list
        visible: nt.showList
        width: nt.narrow ? parent.width : Math.min(320, Math.max(260, parent.width * 0.32))
        height: parent.height
        Rectangle { visible: !nt.narrow; anchors.right: parent.right; y: 20; width: 1; height: parent.height - 40; color: Theme.line }
        RowLayout {
            id: lh
            x: nt.narrow ? 20 : 24; y: 18
            width: parent.width - x - 16
            Txt { Layout.fillWidth: true; text: "Notes"; font.pixelSize: Theme.tXl; font.weight: Font.Medium; font.letterSpacing: -0.6 }
            Btn { kind: "primary"; icon: "plus"; onClicked: nt.add() }
        }
        MonoLabel { id: count; x: lh.x; anchors.top: lh.bottom; anchors.topMargin: 2; text: nt.notes.length + (nt.notes.length === 1 ? " note" : " notes"); visible: nt.notes.length > 0 }
        ListView {
            anchors.top: count.bottom
            anchors.topMargin: 12
            anchors.bottom: parent.bottom
            width: parent.width
            clip: true
            model: nt.notes
            boundsBehavior: Flickable.StopAtBounds
            delegate: Item {
                id: row
                required property var modelData
                required property int index
                readonly property bool on: index === nt.sel && !nt.narrow
                width: ListView.view.width
                height: 70
                // the chosen note: violet title and the blue dot
                Rectangle { visible: row.on; x: 10; y: 21; width: 6; height: 6; radius: 3; color: Theme.accent }
                Column {
                    x: lh.x; anchors.verticalCenter: parent.verticalCenter
                    width: parent.width - x - 20
                    spacing: 4
                    Txt { width: parent.width; text: (row.modelData.text.split("\n")[0] || "New note"); lines: 1; font.weight: Font.Medium; color: row.on ? Theme.strong : Theme.text }
                    Row {
                        width: parent.width
                        spacing: 8
                        MonoLabel { id: when; text: T.relative(row.modelData.at, Store.now); anchors.verticalCenter: parent.verticalCenter }
                        Txt { width: parent.width - when.width - 8; text: row.modelData.text.split("\n")[1] || ""; lines: 1; color: Theme.text2; font.pixelSize: Theme.tSm; anchors.verticalCenter: parent.verticalCenter }
                    }
                }
                Rectangle { visible: row.index < nt.notes.length - 1; anchors.bottom: parent.bottom; x: lh.x; width: parent.width - x - 20; height: 1; color: Theme.line }
                MouseArea { anchors.fill: parent; onClicked: nt.open(row.index) }
            }
        }
        Empty { visible: nt.narrow && !nt.notes.length; anchors.centerIn: parent; width: Math.min(360, parent.width - 40); bare: true; text: "No notes yet." }
    }

    // ── the editor ──
    Item {
        visible: nt.showEditor
        x: nt.narrow ? 0 : list.width
        width: parent.width - x
        height: parent.height
        readonly property int pad: nt.narrow ? 20 : 28
        Empty { visible: nt.sel < 0; anchors.centerIn: parent; width: Math.min(360, parent.width - 40); bare: true; text: "No notes yet." }
        RowLayout {
            id: tools
            visible: nt.sel >= 0
            x: nt.narrow ? 8 : parent.pad; y: 16
            width: parent.width - x - (nt.narrow ? 12 : parent.pad)
            spacing: 8
            Btn { visible: nt.narrow; kind: "ghost"; icon: "back"; iconSize: 22; onClicked: nt.back() }
            MonoLabel { Layout.fillWidth: true; text: nt.sel >= 0 ? T.fmtDay(nt.notes[nt.sel].at) + " · " + T.fmtTime(nt.notes[nt.sel].at) : "" }
            Btn { small: true; icon: "spark"; text: "Send to Orbit"; enabled: nt.sel >= 0 && nt.notes[nt.sel].text.trim() !== ""; onClicked: { Sys.open("work"); Store.ask(nt.notes[nt.sel].text); } }
            Btn { small: true; kind: "ghost"; icon: "trash"; onClicked: nt.remove() }
        }
        Flickable {
            visible: nt.sel >= 0
            anchors.top: tools.bottom
            anchors.topMargin: 10
            anchors.bottom: parent.bottom
            x: parent.pad
            width: parent.width - 2 * parent.pad
            contentHeight: editor.implicitHeight
            clip: true
            TextArea.flickable: TextArea {
                id: editor
                text: nt.sel >= 0 ? nt.notes[nt.sel].text : ""
                onTextChanged: if (activeFocus) nt.update(text)
                wrapMode: TextEdit.Wrap
                color: Theme.text
                font.family: Theme.sans
                font.pixelSize: 18
                leftPadding: 0
                placeholderText: "Start typing"
                placeholderTextColor: Theme.text3
                selectionColor: Theme.accentSoft
                selectedTextColor: Theme.text
                background: null
            }
        }
    }
}
