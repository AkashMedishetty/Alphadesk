import QtQuick
import QtQuick.Layouts
import Orbit
import "../../js/drop.js" as F
import "../../js/time.js" as T

// Choose files to send: folders under home and USB drives (Files), tap files to tick them.
// Back goes up a folder, then closes.
Item {
    id: fp
    property string dir: Files.home
    property var picked: []              // paths
    property var sizes: ({})             // path → bytes
    signal done(var paths)
    signal cancelled()
    readonly property var entries: Files.list(dir).filter(function (e) { return e.name.charAt(0) !== "."; })
    readonly property real total: picked.reduce(function (s, p) { return s + (sizes[p] || 0); }, 0)
    readonly property var places: {
        var h = Files.home;
        var out = [["Home", h], ["Downloads", h + "/Downloads"], ["Pictures", h + "/Pictures"], ["Documents", h + "/Documents"], ["Received", h + "/Downloads/Drop"]];
        if (Files.list("/media").length) out.push(["USB", "/media"]);
        return out.filter(function (p) { return p[1] === h || p[1] === "/media" || fp.exists(p[1]); });
    }
    function exists(p) {
        var i = p.lastIndexOf("/");
        var name = p.slice(i + 1);
        return Files.list(p.slice(0, i), true).some(function (e) { return e.dir && e.name === name; });
    }
    function toggle(e) {
        var i = picked.indexOf(e.path);
        var p = picked.slice();
        if (i >= 0) p.splice(i, 1); else { p.push(e.path); var s = Object.assign({}, sizes); s[e.path] = e.size; sizes = s; }
        picked = p;
    }
    /** Back: up one folder; false at the top. */
    function up() {
        if (dir === Files.home || dir === "/media") return false;
        dir = dir.slice(0, dir.lastIndexOf("/")) || "/";
        if (!Files.allowed(dir)) dir = Files.home;
        return true;
    }
    function rel(d) { return d.indexOf(Files.home) === 0 ? "~" + d.slice(Files.home.length) : d; }

    Item {
        id: head
        width: parent.width
        height: hcol.implicitHeight + 20
        Column {
            id: hcol
            x: fp.width >= 640 ? Theme.s7 : Theme.s4
            y: 12
            width: parent.width - 2 * x
            spacing: 12
            BackHead { title: "Choose files"; sub: fp.rel(fp.dir); backAction: function () { if (!fp.up()) fp.cancelled(); } }
            Flickable {
                width: parent.width
                height: 40
                contentWidth: chips.implicitWidth
                clip: true
                boundsBehavior: Flickable.StopAtBounds
                Row {
                    id: chips
                    spacing: 8
                    Repeater {
                        model: fp.places
                        Chip { required property var modelData; text: modelData[0]; checked: fp.dir === modelData[1]; onClicked: fp.dir = modelData[1] }
                    }
                }
            }
        }
    }

    ListView {
        id: lv
        anchors.top: head.bottom
        anchors.bottom: bar.top
        x: fp.width >= 640 ? Theme.s7 : Theme.s4
        width: parent.width - 2 * x
        clip: true
        model: fp.entries
        boundsBehavior: Flickable.StopAtBounds
        delegate: Row1 {
            id: rw
            required property var modelData
            required property int index
            width: lv.width
            last: index === fp.entries.length - 1
            readonly property bool on: fp.picked.indexOf(modelData.path) >= 0
            bgColor: on ? Theme.accentSoft : "transparent"
            onClicked: modelData.dir ? fp.dir = modelData.path : fp.toggle(modelData)
            Rectangle {
                width: 40; height: 40; radius: 12
                color: Theme.surface2
                Icon { anchors.centerIn: parent; name: modelData.dir ? "clipboard" : F.fileIcon(modelData); size: 18; color: modelData.dir ? Theme.strong : Theme.text2 }
            }
            Column {
                Layout.fillWidth: true
                spacing: 2
                Txt { width: parent.width; text: modelData.name; lines: 1; font.weight: modelData.dir ? Font.Medium : Font.Normal }
                MonoLabel { width: parent.width; text: modelData.dir ? "Folder" : F.size(modelData.size) + " · " + T.relative(new Date(modelData.modified).toISOString(), Store.now) }
            }
            Icon { visible: modelData.dir; name: "chevron"; size: 18; color: Theme.text3 }
            Check { visible: !rw.modelData.dir; on: rw.on; onClicked: fp.toggle(modelData) }
        }
        Empty { visible: fp.entries.length === 0; bare: true; text: "This folder is empty."; y: 20 }
    }

    Rectangle {
        id: bar
        anchors.bottom: parent.bottom
        width: parent.width
        height: 72
        color: Theme.bg
        Rectangle { width: parent.width; height: 1; color: Theme.line }
        RowLayout {
            x: fp.width >= 640 ? Theme.s7 : Theme.s4
            width: parent.width - 2 * x
            anchors.verticalCenter: parent.verticalCenter
            spacing: 12
            Column {
                Layout.fillWidth: true
                MonoLabel { text: fp.picked.length ? fp.picked.length + (fp.picked.length === 1 ? " file" : " files") + " · " + F.size(fp.total) : "Nothing chosen" }
                Txt { visible: fp.picked.length > 0; width: parent.width; text: fp.picked.map(F.base).join(", "); lines: 1; color: Theme.text3; font.pixelSize: Theme.tXs }
            }
            Btn { kind: "ghost"; text: "Cancel"; onClicked: fp.cancelled() }
            Btn { kind: "accent"; icon: "check"; text: fp.picked.length ? "Add " + fp.picked.length : "Add"; enabled: fp.picked.length > 0; onClicked: fp.done(fp.picked) }
        }
    }
}
