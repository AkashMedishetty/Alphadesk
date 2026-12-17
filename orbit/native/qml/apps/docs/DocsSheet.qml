import QtQuick
import QtQuick.Layouts
import QtQuick.Controls.Basic
import Orbit
import "../../js/docs.js" as D

// Spreadsheets (.xlsx, .csv): sheet tabs, column letters and row numbers that stay put (plus
// the file's own frozen panes), column widths and number formats from the file, cached formula
// results. Light editing: tap a cell, type, Enter; add a row; save back to the same file.
Item {
    id: sh
    property var file: null
    signal closed()
    property int selRow: -1
    property int selCol: -1
    property bool menu: false
    property bool confirm: false
    property int rev: 0
    readonly property bool hasSel: selRow > 0 && selCol > 0

    SheetModel { id: sm; onSheetChanged: sh.rev++ }

    function back() {
        if (menu) { menu = false; return true; }
        if (confirm) { confirm = false; return true; }
        if (field.activeFocus) { field.focus = false; return true; }
        if (sm.dirty) { confirm = true; return true; }
        return false;
    }
    function leave() { if (sm.dirty) confirm = true; else closed(); }
    function test(cmd) {
        cmd.split(";").forEach(function (c) {
            if (c.indexOf("cell:") === 0) { var p = c.slice(5).split(","); select(parseInt(p[0]), parseInt(p[1])); }
            else if (c.indexOf("set:") === 0) { field.text = c.slice(4); commit(); }
            else if (c.indexOf("sheet:") === 0) sm.sheet = parseInt(c.slice(6));
            else if (c === "save") save();
            else if (c === "focus") field.forceActiveFocus();
        });
    }
    onFileChanged: if (file) sm.load(file.path)
    function select(r, c) {
        selRow = r; selCol = c;
        field.text = sm.editText(r, c);
    }
    function commit() {
        if (!hasSel) return;
        if (field.text !== sm.editText(selRow, selCol)) sm.setCell(selRow, selCol, field.text);
        select(selRow + 1, selCol);
        body.positionViewAtRow(selRow, TableView.Contain);
    }
    function save() {
        var err = sm.save();
        if (err) Store.toast("urgent", err);
        else Store.toast("success", "Saved " + (sh.file ? sh.file.name : ""));
        return !err;
    }
    // the file's frozen panes, unless they would take most of a narrow screen (split view)
    function stripH(n) { rev; var h = 0; for (var r = 0; r <= n; r++) h += sm.rowHeight(r); return h; }
    function stripW(n) { rev; var w = 0; for (var c = 0; c <= n; c++) w += sm.columnWidth(c); return w; }
    readonly property int fr: stripH(sm.frozenRows) > gridArea.height * 0.45 ? 0 : sm.frozenRows
    readonly property int fc: stripW(sm.frozenCols) > gridArea.width * 0.5 ? 0 : sm.frozenCols
    onFrChanged: relayout()
    onFcChanged: relayout()
    function relayout() { Qt.callLater(function () { body.forceLayout(); topStrip.forceLayout(); leftStrip.forceLayout(); corner.forceLayout(); }); }
    readonly property real topH: stripH(fr)
    readonly property real leftW: stripW(fc)

    Rectangle { anchors.fill: parent; color: Theme.bg }

    DocsBar {
        id: bar
        z: 3
        title: sh.file ? sh.file.name : ""
        meta: sm.error ? "" : sm.csv ? "CSV · " + sm.dataRows + " rows" : "Spreadsheet · " + sm.sheets.length + (sm.sheets.length === 1 ? " sheet" : " sheets") + (sm.dirty ? " · edited" : "")
        onBack: sh.leave()
        Btn { kind: "ghost"; icon: "plus"; text: bar.width >= 600 ? "Add row" : ""; enabled: !sm.error; onClicked: { var r = sm.addRow(); sh.select(r, 1); body.positionViewAtRow(r, TableView.Contain); } }
        Btn { kind: "ghost"; icon: "more"; onClicked: sh.menu = true }
        Btn { visible: sm.dirty; kind: "accent"; icon: "check"; text: "Save"; onClicked: sh.save() }
    }

    Empty {
        visible: sm.error !== ""
        anchors.centerIn: parent
        width: Math.min(420, parent.width - 32)
        bare: true
        icon: "alert"
        text: sm.error
    }

    // ─── edit line: the selected cell's name and its value or formula
    Rectangle {
        id: editRow
        anchors.top: bar.bottom
        width: parent.width
        height: sm.error ? 0 : 60
        visible: height > 0
        color: Theme.bg
        RowLayout {
            anchors.fill: parent
            anchors.leftMargin: Theme.s4
            anchors.rightMargin: Theme.s4
            spacing: Theme.s2
            Rectangle {
                Layout.preferredWidth: Math.max(56, cellName.implicitWidth + 24)
                height: 36
                radius: 18
                color: sh.hasSel ? Theme.strong : Theme.surface2
                MonoLabel { id: cellName; anchors.centerIn: parent; text: sh.hasSel ? sm.cellName(sh.selRow, sh.selCol) : "—"; color: sh.hasSel ? Theme.strongInk : Theme.text3; font.pixelSize: Theme.tXs }
            }
            Input {
                id: field
                Layout.fillWidth: true
                enabled: sh.hasSel
                monoFont: text.charAt(0) === "="
                placeholderText: sh.hasSel ? "Empty cell. Type a value or =SUM(B2:B8)" : "Tap a cell to see or edit it"
                onAccepted: sh.commit()
            }
            Btn { visible: field.activeFocus; kind: "primary"; icon: "check"; onClicked: { sh.commit(); } }
        }
        Rectangle { anchors.bottom: parent.bottom; width: parent.width; height: 1; color: Theme.line }
    }

    // ─── the grid: body + frozen strips (same model, synced)
    Item {
        id: gridArea
        visible: sm.error === ""
        anchors.top: editRow.bottom
        anchors.bottom: tabs.top
        width: parent.width
        clip: true

        Component {
            id: cellDel
            Rectangle {
                id: cd
                required property int row
                required property int column
                required property var display
                required property var header
                required property var bold
                required property var italic
                required property var align
                required property var ink
                required property var fill
                required property var formula
                required property var underline
                readonly property bool selected: row === sh.selRow && column === sh.selCol
                readonly property bool lit: header && ((row === 0 && column === sh.selCol && column > 0) || (column === 0 && row === sh.selRow && row > 0))
                color: lit ? Theme.accentSoft : header ? Theme.surface2 : Theme.surface
                Rectangle { anchors.fill: parent; visible: !!cd.fill && !cd.header; color: cd.fill || "transparent"; opacity: Theme.dark ? 0.32 : 0.28 }
                Rectangle { anchors.right: parent.right; width: 1; height: parent.height; color: cd.header ? Theme.line2 : Theme.line }
                Rectangle { anchors.bottom: parent.bottom; width: parent.width; height: 1; color: cd.header ? Theme.line2 : Theme.line }
                Text {
                    anchors.fill: parent
                    anchors.leftMargin: 8
                    anchors.rightMargin: 8
                    verticalAlignment: Text.AlignVCenter
                    horizontalAlignment: cd.align === 3 ? Text.AlignRight : cd.align === 2 ? Text.AlignHCenter : Text.AlignLeft
                    text: cd.display || ""
                    elide: cd.align === 3 ? Text.ElideLeft : Text.ElideRight
                    color: cd.lit ? Theme.accent : cd.header ? Theme.text3 : (cd.ink && !Theme.dark ? cd.ink : (cd.ink ? Qt.lighter(cd.ink, 1.5) : Theme.text))
                    font.family: cd.header ? Theme.mono : Theme.sans
                    font.pixelSize: cd.header ? Theme.t2xs + 1 : Theme.tSm + 1
                    font.weight: cd.bold ? Font.Medium : Font.Normal
                    font.italic: !!cd.italic
                    font.underline: !!cd.underline
                }
                Rectangle { visible: !!cd.formula && !cd.header; width: 5; height: 5; radius: 2.5; color: Theme.accent; x: 3; y: 3; opacity: 0.8 }
                Rectangle { visible: cd.selected; anchors.fill: parent; color: "transparent"; border.width: 2; border.color: Theme.accent }
                MouseArea {
                    anchors.fill: parent
                    enabled: !cd.header
                    onClicked: {
                        if (cd.selected) { field.forceActiveFocus(); return; }
                        if (field.activeFocus && sh.hasSel && field.text !== sm.editText(sh.selRow, sh.selCol)) sm.setCell(sh.selRow, sh.selCol, field.text);
                        sh.select(cd.row, cd.column);
                    }
                }
            }
        }

        TableView {
            id: body
            anchors.fill: parent
            model: sm
            delegate: cellDel
            clip: true
            boundsBehavior: Flickable.StopAtBounds
            flickDeceleration: 2400
            columnWidthProvider: function (c) { sh.rev; return sm.columnWidth(c); }
            rowHeightProvider: function (r) { sh.rev; return sm.rowHeight(r); }
            ScrollBar.vertical: ScrollBar { width: 8 }
            ScrollBar.horizontal: ScrollBar { height: 8 }
        }
        TableView {
            id: topStrip
            width: parent.width
            height: sh.topH
            model: sm
            delegate: cellDel
            interactive: false
            clip: true
            syncView: body
            syncDirection: Qt.Horizontal
            rowHeightProvider: function (r) { sh.rev; return r <= sh.fr ? sm.rowHeight(r) : 0; }
        }
        TableView {
            id: leftStrip
            width: sh.leftW
            height: parent.height
            model: sm
            delegate: cellDel
            interactive: false
            clip: true
            syncView: body
            syncDirection: Qt.Vertical
            columnWidthProvider: function (c) { sh.rev; return c <= sh.fc ? sm.columnWidth(c) : 0; }
        }
        TableView {
            id: corner
            width: sh.leftW
            height: sh.topH
            model: sm
            delegate: cellDel
            interactive: false
            clip: true
            columnWidthProvider: function (c) { sh.rev; return c <= sh.fc ? sm.columnWidth(c) : 0; }
            rowHeightProvider: function (r) { sh.rev; return r <= sh.fr ? sm.rowHeight(r) : 0; }
        }
        // the freeze lines
        Rectangle { visible: sh.fr > 0; y: sh.topH - 1; width: parent.width; height: 2; color: Theme.strong; opacity: 0.5 }
        Rectangle { visible: sh.fc > 0; x: sh.leftW - 1; width: 2; height: parent.height; color: Theme.strong; opacity: 0.5 }
    }

    // ─── sheet tabs
    Rectangle {
        id: tabs
        anchors.bottom: parent.bottom
        width: parent.width
        height: sm.error ? 0 : 60
        color: Theme.bg
        Rectangle { width: parent.width; height: 1; color: Theme.line }
        Flickable {
            anchors.fill: parent
            anchors.leftMargin: Theme.s4
            anchors.rightMargin: Theme.s4
            contentWidth: tabRow.width
            clip: true
            boundsBehavior: Flickable.StopAtBounds
            Row {
                id: tabRow
                height: parent.height
                spacing: Theme.s2
                Repeater {
                    model: sm.sheets
                    Chip {
                        required property string modelData
                        required property int index
                        anchors.verticalCenter: parent.verticalCenter
                        text: modelData
                        checked: index === sm.sheet
                        onClicked: { sm.sheet = index; sh.selRow = -1; sh.selCol = -1; field.text = ""; }
                    }
                }
                MonoLabel {
                    anchors.verticalCenter: parent.verticalCenter
                    leftPadding: Theme.s2
                    text: sm.dataRows + " rows · " + sm.dataCols + " columns" + (sm.frozenRows || sm.frozenCols ? " · frozen" : "")
                }
            }
        }
    }

    Sheet {
        visible: sh.menu
        title: sh.file ? sh.file.name : ""
        onClosed: sh.menu = false
        Card {
            width: parent.width
            height: mcol.height
            Column {
                id: mcol
                width: parent.width
                Row1 {
                    onClicked: { Docs.copyText(sm.text()); sh.menu = false; Store.toast("success", "Sheet copied as text"); }
                    Icon { name: "copy" }
                    Txt { Layout.fillWidth: true; text: "Copy this sheet" }
                }
                Row1 {
                    onClicked: { sh.menu = false; Sys.open("work"); Store.ask(sh.file.name + (sm.sheets.length > 1 ? " · " + sm.sheets[sm.sheet] : "") + "\n\n" + sm.text().slice(0, 8000)); }
                    Icon { name: "spark" }
                    Txt { Layout.fillWidth: true; text: "Send to Orbit" }
                }
                Row1 {
                    last: true
                    enabled: sm.dirty
                    onClicked: { sh.menu = false; sm.load(sh.file.path); sh.selRow = -1; field.text = ""; Store.toast("info", "Edits discarded"); }
                    Icon { name: "refresh" }
                    Txt { Layout.fillWidth: true; text: "Discard edits"; color: sm.dirty ? Theme.text : Theme.text3 }
                }
            }
        }
    }
    DocsConfirm {
        visible: sh.confirm
        name: sh.file ? sh.file.name : ""
        onClosed: sh.confirm = false
        onSave: { sh.confirm = false; if (sh.save()) sh.closed(); }
        onDiscard: { sh.confirm = false; sh.closed(); }
    }
}
