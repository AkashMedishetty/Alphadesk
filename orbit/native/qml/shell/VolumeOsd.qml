import QtQuick
import Orbit

// Volume indicator shown for a moment after a volume key.
Rectangle {
    id: osd
    property double now: Date.now()
    Timer { interval: 250; running: Date.now() - Sys.volumeShownAt < 2500; repeat: true; onTriggered: osd.now = Date.now() }
    readonly property bool shown: osd.now - Sys.volumeShownAt < 1800 || Date.now() - Sys.volumeShownAt < 1800
    visible: shown
    width: 56
    height: 220
    radius: 28
    color: Qt.rgba(0.08, 0.09, 0.12, 0.92)
    border.width: 1
    border.color: Qt.rgba(1, 1, 1, 0.1)
    Rectangle {
        anchors.bottom: parent.bottom
        anchors.bottomMargin: 46
        anchors.horizontalCenter: parent.horizontalCenter
        width: 8; height: 150; radius: 4
        color: Qt.rgba(1, 1, 1, 0.15)
        Rectangle { anchors.bottom: parent.bottom; width: parent.width; radius: 4; height: parent.height * Sys.volume / 100; color: "#ffffff" }
    }
    Txt { anchors.bottom: parent.bottom; anchors.bottomMargin: 16; anchors.horizontalCenter: parent.horizontalCenter; text: Sys.volume; color: "#ffffff"; font.pixelSize: 13; font.weight: Font.DemiBold }
}
