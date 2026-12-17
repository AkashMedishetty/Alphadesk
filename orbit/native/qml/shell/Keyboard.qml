import QtQuick
import Orbit

// Orbit's keyboard. Types into whatever field has focus (Native.commitText / sendKey).
// Three modes, remembered: docked (full width), split (two halves at the edges, for thumbs; landscape),
// floating (a small keyboard you can move). Drag the grip to resize (docked / split) or move (floating).
// One-shot shift, double-tap caps lock, auto capitals, key preview, held backspace repeats.
Item {
    id: kbd
    property Item target: null
    readonly property bool wanted: !!target && target.hasOwnProperty("cursorPosition") && !target.readOnly
    property string mode: Native.load("kbmode") || "docked"
    readonly property string effMode: mode === "split" && Sys.portrait ? "docked" : mode
    property real keyH: Number(Native.load("kbsize") || 48)
    property string page: "abc"          // abc | 123 | sym | pad
    property bool shift: false
    property bool caps: false
    property double lastShift: 0
    property real fx: -1
    property real fy: -1
    readonly property bool upper: shift || caps
    readonly property int hints: target && target.inputMethodHints !== undefined ? target.inputMethodHints : 0
    readonly property bool numericOnly: (hints & Qt.ImhDigitsOnly) || (hints & Qt.ImhFormattedNumbersOnly) || (hints & Qt.ImhDialableCharactersOnly)
    readonly property bool multiline: !!target && target.hasOwnProperty("wrapMode") && !target.hasOwnProperty("acceptableInput")
    readonly property real gap: 6
    readonly property real barH: 30
    readonly property real rowsH: rowsOf.length * keyH + (rowsOf.length - 1) * 7
    readonly property real panelH: barH + rowsH + 14
    /** Height the screen gives up (floating gives up none). */
    readonly property real reserve: wanted && effMode !== "float" ? panelH : 0

    function setMode(m) { mode = m; Native.save("kbmode", m); }
    onTargetChanged: { page = numericOnly ? "pad" : "abc"; autoCap(); }

    function autoCap() {
        caps = false;
        if (!target || (hints & Qt.ImhNoAutoUppercase) || (hints & Qt.ImhUrlCharactersOnly) || (hints & Qt.ImhEmailCharactersOnly) || target.echoMode === TextInput.Password) { shift = false; return; }
        var before = String(target.text || "").slice(0, target.cursorPosition);
        shift = before.length === 0 || /[.!?]\s$/.test(before) || /\n$/.test(before);
    }
    function type(ch) {
        Native.commitText(upper && page === "abc" ? ch.toUpperCase() : ch);
        if (shift && !caps) shift = false;
        if (ch === " " || ch === ".") Qt.callLater(autoCap);
    }
    function key(k) { Native.sendKey(k); if (k === Qt.Key_Backspace) Qt.callLater(autoCap); }
    function tapShift() {
        var t = Date.now();
        if (t - lastShift < 350) { caps = true; shift = false; }
        else if (caps) { caps = false; shift = false; }
        else shift = !shift;
        lastShift = t;
    }
    function press(label) {
        switch (label) {
        case "⇧": tapShift(); break;
        case "⌫": key(Qt.Key_Backspace); break;
        case "⏎": multiline ? type("\n") : key(Qt.Key_Return); break;
        case "space": type(" "); break;
        case "123": page = "123"; break;
        case "#+=": page = "sym"; break;
        case "ABC": page = "abc"; break;
        default: type(label);
        }
    }
    function units(label) {
        if (label === "space") return effMode === "split" ? 2.6 : 4.6;
        if (label === "⏎") return 1.6;
        if (label === "⇧" || label === "⌫") return 1.45;
        if (label === "123" || label === "ABC" || label === "#+=") return 1.3;
        return 1;
    }

    readonly property var pages: ({
        abc: [["q", "w", "e", "r", "t", "y", "u", "i", "o", "p"], ["a", "s", "d", "f", "g", "h", "j", "k", "l"], ["⇧", "z", "x", "c", "v", "b", "n", "m", "⌫"], ["123", ",", "space", ".", "⏎"]],
        "123": [["1", "2", "3", "4", "5", "6", "7", "8", "9", "0"], ["@", "#", "₹", "&", "*", "(", ")", "'", "\""], ["#+=", "-", "+", "=", "/", ";", ":", "!", "?", "⌫"], ["ABC", ",", "space", ".", "⏎"]],
        sym: [["[", "]", "{", "}", "<", ">", "^", "%", "~", "`"], ["\\", "|", "_", "€", "£", "$", "•", "…", "°"], ["123", "×", "÷", "§", "¶", "©", "®", "™", "⌫"], ["ABC", ",", "space", ".", "⏎"]],
        pad: [["1", "2", "3"], ["4", "5", "6"], ["7", "8", "9"], ["+", "0", "⌫"], ["ABC", "⏎"]]
    })
    readonly property var rowsOf: pages[page]
    // split mode: each row in two halves; the bottom row puts space on both sides
    function half(row, right) {
        if (row.indexOf("space") >= 0) return right ? ["space", ".", "⏎"] : [row[0], ",", "space"];
        var mid = Math.ceil(row.length / 2);
        return right ? row.slice(mid) : row.slice(0, mid);
    }

    // docked: one panel across the bottom
    KbPanel {
        kb: kbd
        visible: kbd.wanted && kbd.effMode === "docked"
        width: kbd.page === "pad" ? Math.min(460, kbd.width) : kbd.width
        anchors.horizontalCenter: parent.horizontalCenter
        anchors.bottom: parent.bottom
    }
    // split: two halves at the bottom corners
    KbPanel {
        kb: kbd
        visible: kbd.wanted && kbd.effMode === "split"
        splitHalf: kbd.page !== "pad"
        width: kbd.page === "pad" ? 340 : Math.min(400, kbd.width * 0.37)
        anchors.left: parent.left
        anchors.bottom: parent.bottom
    }
    KbPanel {
        kb: kbd
        visible: kbd.wanted && kbd.effMode === "split" && kbd.page !== "pad"
        splitHalf: true
        isRight: true
        width: Math.min(400, kbd.width * 0.37)
        anchors.right: parent.right
        anchors.bottom: parent.bottom
    }
    // floating: a small keyboard you can place anywhere
    KbPanel {
        kb: kbd
        id: floatPanel
        visible: kbd.wanted && kbd.effMode === "float"
        width: kbd.page === "pad" ? 300 : Math.min(500, kbd.width * 0.62)
        x: kbd.fx >= 0 ? kbd.fx : (kbd.width - width) / 2
        y: kbd.fy >= 0 ? kbd.fy : kbd.height - height - 24
    }
}
