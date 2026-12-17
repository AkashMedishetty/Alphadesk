import QtQuick
import Orbit

// Text with Orbit defaults. `lines` clamps (1 = single line, elided).
Text {
    property int lines: 0
    color: Theme.text
    font.pixelSize: Theme.tBase
    textFormat: Text.PlainText
    wrapMode: lines === 1 ? Text.NoWrap : Text.Wrap
    maximumLineCount: lines > 0 ? lines : 100000
    elide: lines > 0 ? Text.ElideRight : Text.ElideNone
    lineHeight: 1.0
}
