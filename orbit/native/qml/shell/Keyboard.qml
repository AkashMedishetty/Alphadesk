import QtQuick
import Orbit

// Orbit's own on-screen keyboard. Types into whatever text field has focus (Native.commitText /
// sendKey), so every field in every app works the same. Letters, numbers, symbols and a number
// pad; one-shot shift, double-tap caps lock, auto-capitals, key preview, held backspace repeats.
Rectangle {
    id: kb
    property Item target: null
    readonly property bool wanted: !!target && target.hasOwnProperty("cursorPosition") && !target.readOnly
    property string mode: "abc"   // abc | 123 | sym | pad
    property bool shift: false
    property bool caps: false
    property double lastShift: 0
    readonly property bool upper: shift || caps
    readonly property int hints: target && target.inputMethodHints !== undefined ? target.inputMethodHints : 0
    readonly property bool numericOnly: (hints & Qt.ImhDigitsOnly) || (hints & Qt.ImhFormattedNumbersOnly) || (hints & Qt.ImhDialableCharactersOnly)
    readonly property bool multiline: !!target && target.hasOwnProperty("wrapMode") && !target.hasOwnProperty("acceptableInput")
    readonly property real shownHeight: wanted ? height : 0
    height: wanted ? rows.implicitHeight + 16 : 0
    color: Theme.dark ? "#1b1f27" : "#d4d8e0"
    visible: wanted

    onTargetChanged: { mode = numericOnly ? "pad" : "abc"; autoCap(); }

    function autoCap() {
        caps = false;
        if (!target || (hints & Qt.ImhNoAutoUppercase) || (hints & Qt.ImhUrlCharactersOnly) || (hints & Qt.ImhEmailCharactersOnly) || target.echoMode === TextInput.Password) { shift = false; return; }
        var before = String(target.text || "").slice(0, target.cursorPosition);
        shift = before.length === 0 || /[.!?]\s$/.test(before) || /\n$/.test(before);
    }
    function type(ch) {
        Native.commitText(upper && kb.mode === "abc" ? ch.toUpperCase() : ch);
        if (shift && !caps) shift = false;
        if (ch === " " || ch === "." ) Qt.callLater(autoCap);
    }
    function key(k) { Native.sendKey(k); if (k === Qt.Key_Backspace) Qt.callLater(autoCap); }
    function tapShift() {
        var t = Date.now();
        if (t - lastShift < 350) { caps = true; shift = false; }
        else if (caps) { caps = false; shift = false; }
        else shift = !shift;
        lastShift = t;
    }

    readonly property var layers: ({
        abc: [["q", "w", "e", "r", "t", "y", "u", "i", "o", "p"], ["a", "s", "d", "f", "g", "h", "j", "k", "l"], ["⇧", "z", "x", "c", "v", "b", "n", "m", "⌫"], ["123", ",", "space", ".", "⏎", "⌄"]],
        "123": [["1", "2", "3", "4", "5", "6", "7", "8", "9", "0"], ["@", "#", "₹", "&", "*", "(", ")", "'", "\""], ["#+=", "-", "+", "=", "/", ";", ":", "!", "?", "⌫"], ["ABC", ",", "space", ".", "⏎", "⌄"]],
        sym: [["[", "]", "{", "}", "<", ">", "^", "%", "~", "`"], ["\\", "|", "_", "€", "£", "$", "•", "…", "°"], ["123", "×", "÷", "§", "¶", "©", "®", "™", "⌫"], ["ABC", ",", "space", ".", "⏎", "⌄"]],
        pad: [["1", "2", "3"], ["4", "5", "6"], ["7", "8", "9"], ["+", "0", "⌫"], ["ABC", "⏎", "⌄"]]
    })
    readonly property var rowsOf: layers[mode]

    Column {
        id: rows
        y: 8
        anchors.horizontalCenter: parent.horizontalCenter
        width: kb.mode === "pad" ? Math.min(420, kb.width - 16) : kb.width - 16
        spacing: 7
        Repeater {
            model: kb.rowsOf
            Row {
                id: krow
                required property var modelData
                required property int index
                readonly property real unit: (rows.width - 9 * 6) / 10
                anchors.horizontalCenter: parent.horizontalCenter
                spacing: 6
                Repeater {
                    model: krow.modelData
                    Key {
                        required property string modelData
                        label: modelData
                        unit: kb.mode === "pad" ? (rows.width - 12) / 3 : krow.unit
                        wide: kb.mode === "pad" ? 1 : modelData === "space" ? 4.6 : (modelData === "⏎" ? 1.6 : (modelData === "123" || modelData === "ABC" || modelData === "#+=" ? 1.3 : (modelData === "⇧" || modelData === "⌫" ? 1.45 : 1)))
                        upper: kb.upper
                        caps: kb.caps
                        enterLabel: kb.multiline ? "↵" : "Go"
                        onTapped: {
                            switch (modelData) {
                            case "⇧": kb.tapShift(); break;
                            case "⌫": kb.key(Qt.Key_Backspace); break;
                            case "⏎": kb.multiline ? kb.type("\n") : kb.key(Qt.Key_Return); break;
                            case "space": kb.type(" "); break;
                            case "123": kb.mode = "123"; break;
                            case "#+=": kb.mode = "sym"; break;
                            case "ABC": kb.mode = "abc"; break;
                            case "⌄": if (kb.target) kb.target.focus = false; break;
                            default: kb.type(modelData);
                            }
                        }
                    }
                }
            }
        }
    }
}
