import QtQuick
import QtQuick.Layouts
import QtQuick.Controls.Basic
import Orbit
import "../../js/docs.js" as D

// Plain text: read and edit, save back. Code-like files use DM Mono.
Item {
    id: tv
    property var file: null
    signal closed()
    property string original: ""
    property bool loaded: false
    property bool confirm: false
    readonly property bool dirty: loaded && editor.text !== original
    readonly property bool mono: file ? ["json", "log", "conf", "ini", "yaml", "yml", "sh", "js", "ts", "py", "qml", "xml"].indexOf(D.ext(file.name).toLowerCase()) >= 0 : false

    function back() {
        if (confirm) { confirm = false; return true; }
        if (dirty) { confirm = true; return true; }
        return false;
    }
    function leave() { if (dirty) confirm = true; else closed(); }
    onFileChanged: if (file) { original = Docs.readText(file.path); editor.text = original; loaded = true; }
    function save() {
        var err = Docs.writeText(file.path, editor.text);
        if (err) { Store.toast("urgent", err); return false; }
        original = editor.text;
        Store.toast("success", "Saved " + file.name);
        return true;
    }

    Rectangle { anchors.fill: parent; color: Theme.bg }

    DocsBar {
        id: bar
        z: 2
        title: tv.file ? tv.file.name : ""
        meta: "Text · " + editor.lineCount + (editor.lineCount === 1 ? " line" : " lines") + (tv.dirty ? " · edited" : "")
        onBack: tv.leave()
        Btn { kind: "ghost"; icon: "copy"; onClicked: { Docs.copyText(editor.text); Store.toast("success", "Text copied"); } }
        Btn { kind: "ghost"; icon: "spark"; enabled: editor.text.trim() !== ""; onClicked: { Sys.open("work"); Store.ask(editor.text.slice(0, 8000)); } }
        Btn { visible: tv.dirty; kind: "accent"; icon: "check"; text: "Save"; onClicked: tv.save() }
    }

    Flickable {
        id: fl
        anchors.top: bar.bottom
        anchors.bottom: parent.bottom
        readonly property real pad: tv.width >= 640 ? 40 : 16
        x: Math.max(pad, (tv.width - 760) / 2)
        width: Math.min(760, tv.width - 2 * pad)
        clip: true
        contentHeight: editor.implicitHeight + 80
        boundsBehavior: Flickable.StopAtBounds
        ScrollBar.vertical: ScrollBar { width: 8 }
        TextArea.flickable: TextArea {
            id: editor
            topPadding: 24
            leftPadding: 0
            rightPadding: 0
            wrapMode: TextEdit.Wrap
            color: Theme.text
            selectionColor: Theme.accentSoft
            selectedTextColor: Theme.text
            placeholderText: "Empty file."
            placeholderTextColor: Theme.text3
            font.family: tv.mono ? Theme.mono : Theme.sans
            font.pixelSize: tv.mono ? 14 : 16
            background: null
        }
    }

    DocsConfirm {
        visible: tv.confirm
        name: tv.file ? tv.file.name : ""
        onClosed: tv.confirm = false
        onSave: { tv.confirm = false; if (tv.save()) tv.closed(); }
        onDiscard: { tv.confirm = false; tv.closed(); }
    }
}
