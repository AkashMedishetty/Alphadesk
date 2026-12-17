import QtQuick
import QtQuick.Layouts
import QtQuick.Controls.Basic
import Orbit
import "../js/glyphs.js" as G

// Terminal: a command shell on ShellProcess (sh -c, streamed output). It is not a TTY, so
// full-screen programs (nano, top) do not run here. Night-ink look in both themes.
Item {
    id: tm
    function back() { return false; }

    component Gl: Icon { property string g: "dot"; source: G.url(g, color, stroke) }

    // ─── night ink, from the brand colours ───
    readonly property color ink: Theme.ink
    readonly property color fg: Theme.warm
    readonly property color fg2: Qt.rgba(Theme.warm.r, Theme.warm.g, Theme.warm.b, 0.66)
    readonly property color fg3: Qt.rgba(Theme.warm.r, Theme.warm.g, Theme.warm.b, 0.42)
    readonly property color hair: Qt.rgba(Theme.warm.r, Theme.warm.g, Theme.warm.b, 0.12)
    readonly property color raised: Qt.rgba(Theme.warm.r, Theme.warm.g, Theme.warm.b, 0.06)
    readonly property color spark: Qt.lighter(Theme.blue, 1.32)
    readonly property color alarm: Theme.dark ? Theme.urgent : Qt.lighter(Theme.urgent, 1.75)
    readonly property bool narrow: width < 560
    readonly property int pad: narrow ? Theme.s4 : Theme.s6

    property var history: Store.parse(Native.load("term-history")) || []
    property int histIdx: -1
    property string draft: ""
    property double started: 0
    readonly property string home: Files.home
    function tilde(p) { return p === home ? "~" : p.indexOf(home + "/") === 0 ? "~" + p.slice(home.length) : p; }

    readonly property var quick: ["ls -la", "df -h", "free -m", "uptime", "ip addr", "ps aux", "uname -a", "date", "cat /etc/os-release"]

    ShellProcess {
        id: sh
        onOutput: function (text, error) { tm.append(error ? "err" : "out", text); }
        onFinished: function (code) {
            var ms = Date.now() - tm.started;
            blocks.append({ kind: "exit", text: String(code), cwd: "", ms: ms });
            tm.follow();
        }
    }
    ListModel { id: blocks }

    function append(kind, text) {
        if (!text) return;
        var n = blocks.count;
        if (n && blocks.get(n - 1).kind === kind) {
            var t = blocks.get(n - 1).text + text;
            if (t.length > 60000) t = "…\n" + t.slice(-58000);
            blocks.setProperty(n - 1, "text", t);
        } else {
            blocks.append({ kind: kind, text: text, cwd: "", ms: 0 });
            while (blocks.count > 400) blocks.remove(0);
        }
        follow();
    }
    function follow() { if (out.atYEnd || out.contentHeight <= out.height + 40 || sh.running) Qt.callLater(function () { out.positionViewAtEnd(); }); }

    function run(cmd) {
        cmd = (cmd || "").trim();
        if (!cmd) return;
        if (sh.running) { Store.toast("info", "A command is still running. Stop it first."); return; }
        history = [cmd].concat(history.filter(function (h) { return h !== cmd; })).slice(0, 100);
        Native.save("term-history", JSON.stringify(history));
        histIdx = -1;
        input.text = "";
        if (cmd === "clear") { blocks.clear(); return; }
        if (cmd === "history") {
            blocks.append({ kind: "cmd", text: cmd, cwd: tilde(sh.cwd), ms: 0 });
            append("out", history.slice().reverse().map(function (h, i) { return String(i + 1).padStart(4, " ") + "  " + h; }).join("\n") + "\n");
            return;
        }
        blocks.append({ kind: "cmd", text: cmd, cwd: tilde(sh.cwd), ms: 0 });
        started = Date.now();
        sh.run(cmd);
        Qt.callLater(function () { out.positionViewAtEnd(); });
    }
    function recall(dir) {
        if (!history.length) return;
        if (histIdx === -1) draft = input.text;
        histIdx = Math.max(-1, Math.min(history.length - 1, histIdx + dir));
        input.text = histIdx === -1 ? draft : history[histIdx];
        input.cursorPosition = input.text.length;
    }
    function copy(text) {
        clipEdit.text = text;
        clipEdit.selectAll();
        clipEdit.copy();
        Store.toast("success", "Copied to the clipboard");
    }
    TextEdit { id: clipEdit; visible: false }

    // a capsule on ink
    component TBtn: Rectangle {
        id: tb
        property string g: ""
        property string text: ""
        property color tint: tm.fg2
        property color fill: "transparent"
        signal clicked()
        implicitHeight: 40
        implicitWidth: text !== "" ? tbRow.implicitWidth + 28 : 40
        radius: height / 2
        color: fill
        property bool outline: true
        border.width: outline ? 1 : 0
        border.color: tm.hair
        opacity: enabled ? 1 : 0.4
        Row {
            id: tbRow
            anchors.centerIn: parent
            spacing: 7
            Gl { visible: tb.g !== ""; g: tb.g || "dot"; size: 16; stroke: 2.1; color: tb.tint; anchors.verticalCenter: parent.verticalCenter }
            Txt { visible: tb.text !== ""; text: tb.text; color: tb.tint; font.pixelSize: Theme.tSm; font.weight: Font.Medium; anchors.verticalCenter: parent.verticalCenter }
        }
        MouseArea { anchors.fill: parent; anchors.margins: -3; onClicked: tb.clicked(); onPressedChanged: tb.opacity = pressed ? 0.6 : 1 }
    }

    Rectangle { anchors.fill: parent; color: tm.ink }

    // ─── head ───
    RowLayout {
        id: head
        x: tm.pad
        y: Theme.s4
        width: tm.width - 2 * tm.pad
        height: 52
        spacing: Theme.s3
        Column {
            Layout.fillWidth: true
            spacing: 2
            Txt { text: "Terminal"; color: tm.fg; font.pixelSize: 24; font.weight: Font.Medium; font.letterSpacing: -0.6 }
            Text { width: parent.width; elide: Text.ElideMiddle; text: "sh · " + tm.tilde(sh.cwd) + (tm.narrow ? "" : " · not a full terminal"); color: tm.fg3; font.family: Theme.mono; font.pixelSize: Theme.tXs }
        }
        DotLoader { visible: sh.running; color: tm.spark; size: 7 }
        TBtn { visible: sh.running; g: "stop"; text: "Stop"; tint: tm.alarm; fill: Qt.rgba(tm.alarm.r, tm.alarm.g, tm.alarm.b, 0.14); outline: false; onClicked: sh.interrupt() }
        TBtn { visible: blocks.count > 0; g: "eraser"; text: tm.narrow ? "" : "Clear"; onClicked: blocks.clear() }
    }

    // ─── quick commands ───
    ListView {
        id: chips
        anchors.top: head.bottom
        anchors.topMargin: Theme.s3
        width: tm.width
        height: 40
        orientation: ListView.Horizontal
        spacing: Theme.s2
        leftMargin: tm.pad
        rightMargin: tm.pad
        clip: true
        boundsBehavior: Flickable.StopAtBounds
        model: tm.quick
        delegate: Rectangle {
            required property string modelData
            width: chipTxt.implicitWidth + 28
            height: 40
            radius: 20
            color: "transparent"
            border.width: 1
            border.color: tm.hair
            Text { id: chipTxt; anchors.centerIn: parent; text: modelData; color: tm.fg2; font.family: Theme.mono; font.pixelSize: Theme.tSm }
            MouseArea { anchors.fill: parent; onClicked: tm.run(modelData); onPressedChanged: parent.color = pressed ? tm.raised : "transparent" }
        }
    }

    // ─── output ───
    ListView {
        id: out
        anchors.top: chips.bottom
        anchors.topMargin: Theme.s3
        anchors.bottom: bar.top
        anchors.bottomMargin: Theme.s3
        x: tm.pad
        width: tm.width - 2 * tm.pad
        clip: true
        model: blocks
        spacing: 4
        boundsBehavior: Flickable.StopAtBounds
        ScrollIndicator.vertical: ScrollIndicator { }
        delegate: Item {
            id: blk
            required property string kind
            required property string text
            required property string cwd
            required property double ms
            required property int index
            width: out.width
            height: kind === "cmd" ? cmdRow.implicitHeight + (index > 0 ? 14 : 4) : kind === "exit" ? 22 : body.implicitHeight
            // the command line: cwd in blue, a $ and the command
            Flow {
                id: cmdRow
                visible: blk.kind === "cmd"
                anchors.bottom: parent.bottom
                width: parent.width
                spacing: 8
                Text { text: blk.cwd; color: tm.spark; font.family: Theme.mono; font.pixelSize: Theme.tSm + 1 }
                Text { text: "$"; color: tm.fg3; font.family: Theme.mono; font.pixelSize: Theme.tSm + 1 }
                Text { width: Math.min(implicitWidth, cmdRow.width); text: blk.text; color: tm.fg; font.family: Theme.mono; font.pixelSize: Theme.tSm + 1; wrapMode: Text.WrapAnywhere }
            }
            Text {
                id: body
                visible: blk.kind === "out" || blk.kind === "err"
                width: parent.width
                text: blk.kind === "out" || blk.kind === "err" ? blk.text.replace(/\n$/, "") : ""
                color: blk.kind === "err" ? tm.alarm : tm.fg2
                font.family: Theme.mono
                font.pixelSize: tm.narrow ? Theme.tXs : Theme.tSm
                lineHeight: 1.15
                wrapMode: Text.WrapAnywhere
                textFormat: Text.PlainText
            }
            Row {
                visible: blk.kind === "exit"
                anchors.verticalCenter: parent.verticalCenter
                spacing: 8
                Rectangle { width: 6; height: 6; radius: 3; anchors.verticalCenter: parent.verticalCenter; color: blk.text === "0" ? tm.spark : tm.alarm }
                MonoLabel {
                    text: (blk.text === "0" ? "Done" : blk.text === "130" || blk.text === "143" || blk.text === "15" ? "Stopped" : "Exit " + blk.text) + " · " + (blk.ms < 1000 ? blk.ms + " ms" : (blk.ms / 1000).toFixed(1) + " s")
                    color: blk.text === "0" ? tm.fg3 : tm.alarm
                }
            }
            MouseArea {
                anchors.fill: parent
                enabled: blk.kind !== "exit"
                onPressAndHold: tm.copy(blk.text)
                onClicked: if (blk.kind === "cmd") { input.text = blk.text; input.forceActiveFocus(); }
            }
        }
    }

    // empty: one calm line, and what this shell is
    Column {
        visible: blocks.count === 0
        anchors.centerIn: out
        width: Math.min(out.width, 420)
        spacing: Theme.s3
        Row {
            anchors.horizontalCenter: parent.horizontalCenter
            spacing: 6
            Repeater { model: 3; Rectangle { required property int index; width: 8; height: 8; radius: 4; color: index === 2 ? tm.spark : tm.fg3 } }
        }
        Txt { width: parent.width; horizontalAlignment: Text.AlignHCenter; text: "Run a command, or tap one above."; color: tm.fg2 }
        Txt {
            width: parent.width
            horizontalAlignment: Text.AlignHCenter
            text: "Commands run in sh without a terminal, so full-screen programs like nano or top won't open here. Long-press output to copy it."
            color: tm.fg3
            font.pixelSize: Theme.tSm
        }
    }

    // ─── prompt ───
    Rectangle {
        id: bar
        anchors.bottom: parent.bottom
        anchors.bottomMargin: Theme.s4
        x: tm.pad
        width: tm.width - 2 * tm.pad
        height: 56
        radius: 28
        color: tm.raised
        border.width: 1
        border.color: input.activeFocus ? tm.spark : tm.hair
        RowLayout {
            anchors.fill: parent
            anchors.leftMargin: 20
            anchors.rightMargin: 6
            spacing: 8
            Text {
                visible: !tm.narrow
                Layout.maximumWidth: tm.width * 0.3
                text: tm.tilde(sh.cwd)
                elide: Text.ElideLeft
                color: tm.spark
                font.family: Theme.mono
                font.pixelSize: Theme.tSm + 1
            }
            Text { text: "$"; color: tm.fg3; font.family: Theme.mono; font.pixelSize: Theme.tSm + 1 }
            TextField {
                id: input
                Layout.fillWidth: true
                background: null
                leftPadding: 0
                color: tm.fg
                placeholderText: sh.running ? "Running…" : "Type a command"
                placeholderTextColor: tm.fg3
                selectionColor: Qt.rgba(tm.spark.r, tm.spark.g, tm.spark.b, 0.35)
                selectedTextColor: tm.fg
                font.family: Theme.mono
                font.pixelSize: Theme.tBase
                inputMethodHints: Qt.ImhNoAutoUppercase | Qt.ImhNoPredictiveText | Qt.ImhPreferLatin
                onAccepted: tm.run(text)
                Keys.onUpPressed: tm.recall(1)
                Keys.onDownPressed: tm.recall(-1)
            }
            TBtn { g: "up"; enabled: tm.history.length > 0 && tm.histIdx < tm.history.length - 1; implicitWidth: 44; implicitHeight: 44; border.width: 0; onClicked: tm.recall(1) }
            TBtn { g: "down"; enabled: tm.histIdx > -1; implicitWidth: 44; implicitHeight: 44; border.width: 0; onClicked: tm.recall(-1) }
            Rectangle {
                implicitWidth: 44
                implicitHeight: 44
                radius: 22
                color: sh.running ? Qt.rgba(tm.alarm.r, tm.alarm.g, tm.alarm.b, 0.16) : tm.spark
                opacity: sh.running || input.text.trim() !== "" ? 1 : 0.45
                Icon { anchors.centerIn: parent; name: sh.running ? "stop" : "send"; size: 18; stroke: 2.2; color: sh.running ? tm.alarm : Theme.accentInk }
                MouseArea { anchors.fill: parent; onClicked: sh.running ? sh.interrupt() : tm.run(input.text) }
            }
        }
    }
}
