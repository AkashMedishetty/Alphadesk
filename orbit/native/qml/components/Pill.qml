import QtQuick
import Orbit

// .pill (uppercase status tag), optional leading dot / icon.
Rectangle {
    id: p
    property string text: ""
    property string tone: ""
    property bool dot: false
    property bool pulse: false
    property string icon: ""
    implicitHeight: 22
    implicitWidth: row.implicitWidth + 16
    radius: 11
    color: Theme.toneSoft(tone)
    Row {
        id: row
        anchors.centerIn: parent
        spacing: 5
        Dot { visible: p.dot; tone: p.tone === "" ? "" : p.tone; pulse: p.pulse; anchors.verticalCenter: parent.verticalCenter }
        Icon { visible: p.icon !== ""; name: p.icon; size: 12; stroke: 2.2; color: Theme.tone(p.tone); anchors.verticalCenter: parent.verticalCenter }
        Txt { text: p.text.toUpperCase(); color: Theme.tone(p.tone); font.pixelSize: Theme.t2xs; font.weight: Font.DemiBold; font.letterSpacing: 0.3; anchors.verticalCenter: parent.verticalCenter }
    }
}
