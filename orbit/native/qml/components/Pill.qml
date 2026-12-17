import QtQuick
import Orbit

// A small status capsule: sentence case, optional leading dot (the brand dot) or icon.
Rectangle {
    id: p
    property string text: ""
    property string tone: ""
    property bool dot: false
    property bool pulse: false
    property string icon: ""
    implicitHeight: 24
    implicitWidth: row.implicitWidth + 18
    radius: height / 2
    color: Theme.toneSoft(p.tone)
    Row {
        id: row
        anchors.centerIn: parent
        spacing: 6
        Dot { visible: p.dot; tone: p.tone === "" ? "strong" : p.tone; pulse: p.pulse; anchors.verticalCenter: parent.verticalCenter }
        Icon { visible: p.icon !== ""; name: p.icon; size: 12; stroke: 2.2; color: Theme.tone(p.tone === "" ? "" : p.tone); anchors.verticalCenter: parent.verticalCenter }
        Txt { text: p.text.length ? p.text.charAt(0).toUpperCase() + p.text.slice(1).replace(/_/g, " ") : ""; color: p.tone === "" ? Theme.text2 : Theme.tone(p.tone); font.pixelSize: Theme.tXs; font.weight: Font.Medium; anchors.verticalCenter: parent.verticalCenter }
    }
}
