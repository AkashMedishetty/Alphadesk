import QtQuick
import Orbit

// Production voice: DM Mono, all caps, tracked ("RUN OF SHOW", "CUE 02", "08:00").
Text {
    color: Theme.text3
    font.family: Theme.mono
    font.pixelSize: Theme.t2xs
    font.letterSpacing: 1.2
    font.capitalization: Font.AllUppercase
    textFormat: Text.PlainText
    elide: Text.ElideRight
}
