import QtQuick
import QtQuick.Layouts
import QtQuick.Controls.Basic
import Orbit
import "../js/time.js" as T

// Notes: quick local notes (saved on the tablet), with "Send to Orbit" to turn one into work.
Item {
    id: nt
    function back() { return false; }
    property var notes: Store.parse(Native.load("notes")) || []
    property int sel: notes.length ? 0 : -1
    function persist() { Native.save("notes", JSON.stringify(notes)); }
    function add() { notes = [{ id: Date.now(), text: "", at: new Date().toISOString() }].concat(notes); sel = 0; persist(); editor.forceActiveFocus(); }
    function update(text) { if (sel < 0) return; var n = notes.slice(); n[sel] = Object.assign({}, n[sel], { text: text, at: new Date().toISOString() }); notes = n; saveTimer.restart(); }
    function remove() { if (sel < 0) return; var n = notes.slice(); n.splice(sel, 1); notes = n; sel = n.length ? 0 : -1; persist(); }
    Timer { id: saveTimer; interval: 800; onTriggered: nt.persist() }

    Rectangle {
        id: list
        width: 300
        height: parent.height
        color: Theme.bg2
        Rectangle { anchors.right: parent.right; width: 1; height: parent.height; color: Theme.line }
        RowLayout {
            id: lh
            x: 20; y: 18
            width: parent.width - 32
            Txt { Layout.fillWidth: true; text: "Notes"; font.pixelSize: Theme.tXl; font.weight: Font.DemiBold }
            Btn { kind: "primary"; icon: "plus"; onClicked: nt.add() }
        }
        ListView {
            anchors.top: lh.bottom
            anchors.topMargin: 12
            anchors.bottom: parent.bottom
            width: parent.width
            clip: true
            model: nt.notes
            delegate: Rectangle {
                required property var modelData
                required property int index
                width: ListView.view.width
                height: 68
                color: index === nt.sel ? Theme.surface2 : "transparent"
                Column {
                    x: 20; anchors.verticalCenter: parent.verticalCenter
                    width: parent.width - 40
                    Txt { width: parent.width; text: (modelData.text.split("\n")[0] || "New note"); lines: 1; font.weight: Font.Medium }
                    Txt { width: parent.width; text: T.relative(modelData.at, Store.now) + " · " + (modelData.text.split("\n")[1] || ""); lines: 1; color: Theme.text3; font.pixelSize: Theme.tXs }
                }
                MouseArea { anchors.fill: parent; onClicked: nt.sel = index }
            }
        }
    }
    Item {
        x: list.width
        width: parent.width - list.width
        height: parent.height
        Empty { visible: nt.sel < 0; anchors.centerIn: parent; width: 360; bare: true; icon: "edit"; text: "No notes yet. Tap + to write one." }
        RowLayout {
            id: tools
            visible: nt.sel >= 0
            x: 24; y: 16
            width: parent.width - 48
            spacing: 8
            Txt { Layout.fillWidth: true; text: nt.sel >= 0 ? T.fmtDay(nt.notes[nt.sel].at) + " · " + T.fmtTime(nt.notes[nt.sel].at) : ""; color: Theme.text3; font.pixelSize: Theme.tXs }
            Btn { small: true; icon: "spark"; text: "Send to Orbit"; enabled: nt.sel >= 0 && nt.notes[nt.sel].text.trim() !== ""; onClicked: { Sys.open("work"); Store.ask(nt.notes[nt.sel].text); } }
            Btn { small: true; kind: "ghost"; icon: "trash"; onClicked: nt.remove() }
        }
        Flickable {
            visible: nt.sel >= 0
            anchors.top: tools.bottom
            anchors.topMargin: 8
            anchors.bottom: parent.bottom
            x: 24
            width: parent.width - 48
            contentHeight: editor.implicitHeight
            clip: true
            TextArea.flickable: TextArea {
                id: editor
                text: nt.sel >= 0 ? nt.notes[nt.sel].text : ""
                onTextChanged: if (activeFocus) nt.update(text)
                wrapMode: TextEdit.Wrap
                color: Theme.text
                font.pixelSize: 18
                placeholderText: "Start typing…"
                placeholderTextColor: Theme.text3
                background: null
            }
        }
    }
}
