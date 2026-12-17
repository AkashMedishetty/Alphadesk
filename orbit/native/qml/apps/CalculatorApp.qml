import QtQuick
import QtQuick.Layouts
import Orbit
import "../js/calc.js" as C
import "../js/glyphs.js" as G

// Calculator: standard keys, scientific keys beside them when the pane is wide (a toggle when not),
// a history tape, live preview, copy. Expressions are parsed by js/calc.js (no eval).
Item {
    id: ca
    focus: true

    component Gl: Icon { property string g: "dot"; source: G.url(g, color, stroke) }

    readonly property bool wide: width >= 760 && width > height * 1.2
    property bool sciOpen: Native.load("calc-sci") === "1"
    readonly property bool showSci: wide || sciOpen
    /** Short panes show the scientific keys in place of the keypad (they flip back after use). */
    readonly property bool swap: !wide && height < 760
    property bool deg: Native.load("calc-angle") !== "rad"
    property bool inv: false

    property string expr: ""
    property string lastExpr: ""
    property bool justEvaluated: false
    property double ans: 0
    property string error: ""
    property var tape: Store.parse(Native.load("calc-history")) || []

    readonly property var preview: {
        if (justEvaluated || !/[+−×÷^!%(√a-z]/.test(expr.replace(/^−/, ""))) return null;
        try { return C.evaluate(expr, deg, ans); } catch (e) { return null; }
    }
    readonly property string bigText: justEvaluated ? C.format(ans) : expr ? pretty(expr) : "0"

    /** Spaces around binary operators: "12 × 3 − 4". */
    function pretty(s) {
        var out = "";
        for (var i = 0; i < s.length; i++) {
            var c = s[i];
            if ("+−×÷".indexOf(c) >= 0) {
                var p = out.replace(/\s+$/, "");
                var prev = p[p.length - 1];
                if (prev && /[\d)πe!%s.]/.test(prev)) { out = p + " " + c + " "; continue; }
            }
            out += c;
        }
        return out.replace(/\s+mod\s+/g, " mod ");
    }

    function press(a) {
        error = "";
        switch (a) {
        case "clear": expr = ""; justEvaluated = false; return;
        case "back":
            if (justEvaluated) { expr = ""; justEvaluated = false; return; }
            var m = /(sin⁻¹\(|cos⁻¹\(|tan⁻¹\(|sin\(|cos\(|tan\(|ln\(|log\(|√\(|e\^\(|10\^\(|\^\(−1\)| mod |Ans)$/.exec(expr);
            expr = m ? expr.slice(0, -m[0].length) : expr.slice(0, -1);
            return;
        case "neg": negate(); return;
        case "=": equals(); return;
        case "inv": inv = !inv; return;
        case "deg": deg = !deg; Native.save("calc-angle", deg ? "deg" : "rad"); return;
        }
        var binary = /^(\+|−|×|÷|\^| mod )$/.test(a);
        var postfixTok = a === "!" || a === "%" || a === "^2" || a === "^(−1)";
        if (justEvaluated) {
            expr = (binary || postfixTok) ? C.plain(ans) : "";
            justEvaluated = false;
        }
        if (binary) {
            if (expr === "" && a !== "−") expr = tape.length ? "Ans" : "0";
            // replace a trailing operator (but allow 3 × −2)
            var t = /(\+|−|×|÷|\^| mod )$/.exec(expr);
            if (t && !(a === "−" && t[0] !== "−" && t[0] !== "+")) expr = expr.slice(0, -t[0].length);
        }
        if (a === "." ) {
            var num = /[\d.]*$/.exec(expr)[0];
            if (num.indexOf(".") >= 0) return;
            if (num === "") a = "0.";
        }
        if (expr.length > 160) return;
        expr += a;
    }
    function negate() {
        if (justEvaluated) { expr = C.plain(ans); justEvaluated = false; }
        var m = /(^|[+−×÷^(\s])(−?)([\d.]+|π|e|Ans)$/.exec(expr);
        if (!m) { expr += "−"; return; }
        var start = expr.length - m[2].length - m[3].length;
        expr = expr.slice(0, start) + (m[2] ? "" : "−") + m[3];
    }
    function equals() {
        if (!expr) return;
        try {
            var v = C.evaluate(expr, deg, ans);
            expr = C.balance(expr);
            tape = [{ expr: pretty(expr), result: C.format(v), value: v }].concat(tape).slice(0, 60);
            Native.save("calc-history", JSON.stringify(tape));
            lastExpr = expr;
            ans = v;
            justEvaluated = true;
            resultPop.restart();
        } catch (e) {
            error = e.message === "Incomplete" || e.message === "Empty" ? "Finish the expression first." : e.message + ".";
            shake.restart();
        }
    }
    function useEntry(h) {
        if (justEvaluated || expr === "" || /(\+|−|×|÷|\^|\(| mod )$/.test(expr)) {
            if (justEvaluated) { expr = ""; justEvaluated = false; }
            expr += C.plain(h.value);
        } else {
            expr = C.plain(h.value);
        }
        error = "";
    }
    function copyResult() {
        var s = justEvaluated ? C.plain(ans) : preview !== null ? C.plain(preview) : expr;
        if (!s) return;
        clipEdit.text = s.replace(/−/g, "-");
        clipEdit.selectAll();
        clipEdit.copy();
        Store.toast("success", "Copied " + s);
    }
    function clearTape() { tape = []; Native.save("calc-history", ""); }
    function back() {
        if (sciOpen && !wide) { sciOpen = false; Native.save("calc-sci", ""); return true; }
        return false;
    }

    TextEdit { id: clipEdit; visible: false }

    Keys.onPressed: function (e) {
        var map = { "+": "+", "-": "−", "*": "×", "/": "÷", "^": "^", "(": "(", ")": ")", "%": "%", "!": "!", ".": ".", ",": "." };
        if (e.key === Qt.Key_Return || e.key === Qt.Key_Enter || e.text === "=") press("=");
        else if (e.key === Qt.Key_Backspace) press("back");
        else if (e.key === Qt.Key_Escape || e.key === Qt.Key_Delete) press("clear");
        else if ((e.modifiers & Qt.ControlModifier) && e.key === Qt.Key_C) copyResult();
        else if (/^[0-9]$/.test(e.text)) press(e.text);
        else if (map[e.text]) press(map[e.text]);
        else return;
        e.accepted = true;
    }

    // ─── keys ───
    readonly property var stdKeys: [
        { l: "AC", k: "util", a: "clear" }, { g: "backspace", k: "util", a: "back" }, { l: "%", k: "op", a: "%" }, { l: "÷", k: "op", a: "÷" },
        { l: "7", a: "7" }, { l: "8", a: "8" }, { l: "9", a: "9" }, { l: "×", k: "op", a: "×" },
        { l: "4", a: "4" }, { l: "5", a: "5" }, { l: "6", a: "6" }, { l: "−", k: "op", a: "−" },
        { l: "1", a: "1" }, { l: "2", a: "2" }, { l: "3", a: "3" }, { l: "+", k: "op", a: "+" },
        { l: "±", k: "util", a: "neg" }, { l: "0", a: "0" }, { l: ".", a: "." }, { l: "=", k: "eq", a: "=" }
    ]
    readonly property var sciKeys: [
        { l: "(", a: "(" }, { l: ")", a: ")" }, { l: "x²", a: "^2" }, { l: "xʸ", a: "^" },
        { l: inv ? "sin⁻¹" : "sin", a: inv ? "sin⁻¹(" : "sin(" }, { l: inv ? "cos⁻¹" : "cos", a: inv ? "cos⁻¹(" : "cos(" }, { l: inv ? "tan⁻¹" : "tan", a: inv ? "tan⁻¹(" : "tan(" }, { l: "√", a: "√(" },
        { l: "ln", a: "ln(" }, { l: "log", a: "log(" }, { l: "eˣ", a: "e^(" }, { l: "x⁻¹", a: "^(−1)" },
        { l: "π", a: "π" }, { l: "e", a: "e" }, { l: "x!", a: "!" }, { l: "mod", a: " mod " },
        { l: "2nd", a: "inv", on: inv }, { l: deg ? "Deg" : "Rad", a: "deg", on: true }, { l: "Ans", a: "Ans" }, { l: "10ˣ", a: "10^(" }
    ]

    component Key: Rectangle {
        id: key
        property var spec: ({})
        readonly property string kind: spec.k || (spec.on !== undefined ? "toggle" : "num")
        property bool sci: false
        readonly property real labelSize: sci ? Math.min(19, height * 0.36) : Math.min(kind === "num" ? 30 : kind === "util" ? 24 : 38, height * (kind === "op" || kind === "eq" ? 0.56 : 0.44))
        radius: Math.min(width, height) / 2
        color: kind === "eq" ? Theme.strong
             : kind === "op" ? Theme.strongSoft
             : kind === "toggle" && spec.on && spec.a === "inv" ? Theme.accentSoft
             : sci || kind === "util" || kind === "toggle" ? "transparent" : Theme.surface
        border.width: kind === "eq" || kind === "op" ? 0 : 1
        border.color: sci ? Theme.line : Theme.line2
        Behavior on scale { NumberAnimation { duration: Theme.fast; easing.type: Easing.OutBack } }
        Txt {
            visible: !key.spec.g
            anchors.centerIn: parent
            text: key.spec.l || ""
            font.pixelSize: key.labelSize
            font.weight: key.kind === "eq" || key.kind === "op" ? Font.Medium : Font.Normal
            font.family: key.kind === "toggle" ? Theme.mono : Theme.sans
            font.capitalization: key.kind === "toggle" ? Font.AllUppercase : Font.MixedCase
            font.letterSpacing: key.kind === "toggle" ? 1 : 0
            color: key.kind === "eq" ? Theme.strongInk
                 : key.kind === "op" ? Theme.strong
                 : key.kind === "toggle" ? (key.spec.on && key.spec.a === "inv" ? Theme.accent : Theme.text2)
                 : key.kind === "util" ? Theme.text2
                 : key.sci ? Theme.text2 : Theme.text
        }
        Gl { visible: !!key.spec.g; anchors.centerIn: parent; g: key.spec.g || "dot"; size: Math.min(26, key.height * 0.4); color: Theme.text2 }
        MouseArea {
            anchors.fill: parent
            onPressedChanged: key.scale = pressed ? 0.93 : 1
            onClicked: {
                ca.forceActiveFocus();
                ca.press(key.spec.a);
                if (key.sci && ca.swap && key.spec.a !== "inv" && key.spec.a !== "deg" && key.spec.a !== "(" && key.spec.a !== ")") ca.sciOpen = false;
            }
            onPressAndHold: if (key.spec.a === "back") ca.press("clear")
        }
    }

    // ─────────────── history tape (wide) ───────────────
    Rectangle {
        id: side
        visible: ca.wide
        width: ca.wide ? Math.min(280, ca.width * 0.28) : 0
        height: parent.height
        color: Theme.bg2
        Rectangle { anchors.right: parent.right; width: 1; height: parent.height; color: Theme.line }
        RowLayout {
            id: sideHead
            x: Theme.s5; y: Theme.s5
            width: parent.width - Theme.s5 - Theme.s3
            Txt { Layout.fillWidth: true; text: "Calculator"; font.pixelSize: 28; font.weight: Font.Medium; font.letterSpacing: -0.8 }
        }
        RowLayout {
            id: tapeHead
            anchors.top: sideHead.bottom
            anchors.topMargin: Theme.s4
            x: Theme.s5
            width: parent.width - Theme.s5 - Theme.s3
            height: 34
            MonoLabel { Layout.fillWidth: true; text: "History · " + ca.tape.length }
            Btn { visible: ca.tape.length > 0; small: true; kind: "ghost"; text: "Clear"; onClicked: ca.clearTape() }
        }
        ListView {
            anchors.top: tapeHead.bottom
            anchors.topMargin: Theme.s2
            anchors.bottom: parent.bottom
            width: parent.width
            clip: true
            model: ca.tape
            boundsBehavior: Flickable.StopAtBounds
            delegate: tapeRow
        }
        Txt { visible: ca.tape.length === 0; x: Theme.s5; y: tapeHead.y + 50; width: parent.width - 2 * Theme.s5; text: "Results appear here."; color: Theme.text3; font.pixelSize: Theme.tSm }
    }
    Component {
        id: tapeRow
        Item {
            required property var modelData
            required property int index
            width: ListView.view.width
            height: col.implicitHeight + 20
            Column {
                id: col
                x: Theme.s5
                y: 10
                width: parent.width - Theme.s5 - Theme.s4
                spacing: 2
                Txt { width: parent.width; horizontalAlignment: Text.AlignRight; text: modelData.expr; lines: 2; color: Theme.text3; font.pixelSize: Theme.tSm }
                Txt { width: parent.width; horizontalAlignment: Text.AlignRight; text: "= " + modelData.result; lines: 1; font.pixelSize: Theme.tLg }
            }
            Rectangle { anchors.bottom: parent.bottom; x: Theme.s5; width: parent.width - Theme.s5 - Theme.s4; height: 1; color: Theme.line }
            MouseArea { anchors.fill: parent; onClicked: ca.useEntry(modelData) }
        }
    }

    // ─────────────── display + keys ───────────────
    Item {
        id: main
        x: side.width
        width: parent.width - side.width
        height: parent.height
        readonly property int pad: width >= 560 ? Theme.s6 : Theme.s4
        readonly property int gap: width >= 560 ? 10 : 8
        readonly property real dispH: ca.wide ? Math.max(150, height * 0.3) : Math.max(130, height * (ca.sciOpen && !ca.swap ? 0.24 : 0.34))

        // the display: tape (narrow), expression, live preview
        Item {
            id: disp
            x: main.pad
            y: Theme.s3
            width: main.width - 2 * main.pad
            height: main.dispH

            RowLayout {
                id: dispTop
                width: parent.width
                height: 44
                spacing: Theme.s2
                Chip { visible: !ca.wide; text: "Scientific"; checked: ca.sciOpen; onClicked: { ca.sciOpen = !ca.sciOpen; Native.save("calc-sci", ca.sciOpen ? "1" : ""); } }
                MonoLabel { visible: ca.showSci; text: ca.deg ? "Degrees" : "Radians"; Layout.leftMargin: ca.wide ? 0 : Theme.s2 }
                Item { Layout.fillWidth: true }
                Btn { visible: !ca.wide && ca.tape.length > 0; small: true; kind: "ghost"; text: "Clear history"; onClicked: ca.clearTape() }
                Btn { small: true; icon: "copy"; text: "Copy"; enabled: ca.justEvaluated || ca.preview !== null || ca.expr !== ""; onClicked: ca.copyResult() }
            }

            // narrow: the last results stack above the expression
            ListView {
                visible: !ca.wide
                anchors.top: dispTop.bottom
                anchors.topMargin: 4
                anchors.bottom: exprCol.top
                width: parent.width
                clip: true
                interactive: contentHeight > height
                verticalLayoutDirection: ListView.BottomToTop
                model: ca.wide ? [] : ca.tape.slice(ca.justEvaluated ? 1 : 0, 20)
                delegate: Item {
                    required property var modelData
                    width: ListView.view.width
                    height: 26
                    Txt { anchors.right: parent.right; width: parent.width; horizontalAlignment: Text.AlignRight; lines: 1; text: modelData.expr + " = " + modelData.result; color: Theme.text3; font.pixelSize: Theme.tSm + 1 }
                    MouseArea { anchors.fill: parent; onClicked: ca.useEntry(modelData) }
                }
            }

            Column {
                id: exprCol
                anchors.bottom: parent.bottom
                width: parent.width
                spacing: 2
                Txt {
                    width: parent.width
                    horizontalAlignment: Text.AlignRight
                    text: ca.justEvaluated ? ca.pretty(ca.lastExpr) + " =" : " "
                    lines: 1
                    elide: Text.ElideLeft
                    color: Theme.text3
                    font.pixelSize: Theme.tLg
                }
                Item {
                    width: parent.width
                    height: big.height
                    transform: Translate { id: shakeX }
                    Text {
                        id: big
                        width: parent.width
                        height: Math.round(Math.min(main.width < 560 ? 60 : 72, main.dispH * 0.42))
                        horizontalAlignment: Text.AlignRight
                        verticalAlignment: Text.AlignBottom
                        text: ca.bigText
                        color: Theme.text
                        font.family: Theme.sans
                        font.pixelSize: height
                        font.weight: Font.Normal
                        font.letterSpacing: -height * 0.03
                        fontSizeMode: Text.HorizontalFit
                        minimumPixelSize: 24
                        elide: Text.ElideLeft
                        textFormat: Text.PlainText
                        transformOrigin: Item.Right
                    }
                }
                Txt {
                    width: parent.width
                    horizontalAlignment: Text.AlignRight
                    lines: 1
                    text: ca.error !== "" ? ca.error : ca.preview !== null ? "= " + C.format(ca.preview) : " "
                    color: ca.error !== "" ? Theme.urgent : Theme.text2
                    font.pixelSize: Theme.tLg
                }
            }
            SequentialAnimation {
                id: shake
                NumberAnimation { target: shakeX; property: "x"; to: -10; duration: 50 }
                NumberAnimation { target: shakeX; property: "x"; to: 8; duration: 70 }
                NumberAnimation { target: shakeX; property: "x"; to: 0; duration: 200; easing.type: Easing.OutBack }
            }
            SequentialAnimation {
                id: resultPop
                NumberAnimation { target: big; property: "scale"; from: 0.9; to: 1; duration: Theme.slow; easing.type: Easing.OutBack; easing.overshoot: 1.6 }
            }
        }

        // keys
        Item {
            id: pad
            x: main.pad
            anchors.top: disp.bottom
            anchors.topMargin: Theme.s4
            anchors.bottom: parent.bottom
            anchors.bottomMargin: Theme.s5
            width: main.width - 2 * main.pad

            // landscape-wide: scientific (4 columns) beside standard (4 columns)
            Row {
                visible: ca.wide
                anchors.fill: parent
                spacing: main.gap * 2.2
                Grid {
                    id: sciWide
                    columns: 4
                    spacing: main.gap
                    readonly property real kw: (pad.width - main.gap * 2.2 - 6 * main.gap) / 8 * 0.86
                    readonly property real kh: (pad.height - 4 * main.gap) / 5
                    Repeater { model: ca.wide ? ca.sciKeys : []; Key { required property var modelData; spec: modelData; sci: true; width: sciWide.kw; height: sciWide.kh } }
                }
                Grid {
                    id: stdWide
                    columns: 4
                    spacing: main.gap
                    readonly property real kw: (pad.width - main.gap * 2.2 - 6 * main.gap - 4 * sciWide.kw) / 4
                    readonly property real kh: sciWide.kh
                    Repeater { model: ca.wide ? ca.stdKeys : []; Key { required property var modelData; spec: modelData; width: stdWide.kw; height: stdWide.kh } }
                }
            }

            // otherwise: scientific rows (when open) above the standard keys; in short panes the
            // scientific keys take the keypad's place until one is used
            Column {
                visible: !ca.wide
                anchors.fill: parent
                spacing: main.gap
                readonly property bool both: ca.sciOpen && !ca.swap
                readonly property real rowsH: pad.height - (both ? 9 : 4) * main.gap
                readonly property real sciH: both ? Math.max(44, rowsH * 0.075) : (rowsH / 5)
                readonly property real stdH: both ? (rowsH - 5 * sciH) / 5 : rowsH / 5
                Grid {
                    id: sciNarrow
                    visible: ca.sciOpen
                    columns: 4
                    spacing: main.gap
                    Repeater { model: !ca.wide && ca.sciOpen ? ca.sciKeys : []; Key { required property var modelData; spec: modelData; sci: true; width: (pad.width - 3 * main.gap) / 4; height: Math.min(sciNarrow.parent.sciH, 90) } }
                }
                Grid {
                    id: stdNarrow
                    visible: !ca.sciOpen || !ca.swap
                    columns: 4
                    spacing: main.gap
                    Repeater { model: ca.wide ? [] : ca.stdKeys; Key { required property var modelData; spec: modelData; width: (pad.width - 3 * main.gap) / 4; height: Math.min(stdNarrow.parent.stdH, 104) } }
                }
            }
        }
    }
}
