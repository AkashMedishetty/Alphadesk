import QtQuick

// Tap target with instant feedback (scale + dim), like .press / :active on the web client.
MouseArea {
    id: m
    property Item target: parent
    property real pressedScale: 0.97
    anchors.fill: parent
    enabled: !!target && target.enabled
    onPressedChanged: if (target) { target.scale = pressed ? pressedScale : 1; target.opacity = pressed ? 0.72 : 1; }
    onCanceled: if (target) { target.scale = 1; target.opacity = 1; }
}
