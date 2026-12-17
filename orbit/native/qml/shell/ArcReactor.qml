import QtQuick
import Orbit

// Jarvis' core: concentric segmented rings that turn slowly, faster while thinking.
Item {
    id: ar
    property int size: 200
    property bool active: false
    property color tint: "#7fd8ff"
    width: size
    height: size
    Repeater {
        model: [{ r: 0.48, seg: 24, w: 2, speed: 22000, dir: 1, a: 0.35 }, { r: 0.40, seg: 6, w: 6, speed: 14000, dir: -1, a: 0.75 }, { r: 0.31, seg: 36, w: 1.5, speed: 30000, dir: 1, a: 0.5 }]
        Canvas {
            required property var modelData
            anchors.fill: parent
            renderStrategy: Canvas.Cooperative
            onPaint: {
                var c = getContext("2d");
                c.reset();
                var cx = width / 2, R = width * modelData.r, n = modelData.seg, gap = n > 10 ? 0.35 : 0.18;
                c.strokeStyle = ar.tint;
                c.globalAlpha = modelData.a;
                c.lineWidth = modelData.w;
                for (var i = 0; i < n; i++) {
                    var a0 = (i / n) * Math.PI * 2, a1 = a0 + (Math.PI * 2 / n) * (1 - gap);
                    c.beginPath(); c.arc(cx, cx, R, a0, a1); c.stroke();
                }
            }
            RotationAnimation on rotation {
                from: 0; to: 360 * modelData.dir
                duration: ar.active ? modelData.speed / 4 : modelData.speed
                loops: Animation.Infinite
                running: ar.visible
            }
        }
    }
    Rectangle {
        anchors.centerIn: parent
        width: ar.size * 0.36; height: width; radius: width / 2
        color: "transparent"
        border.width: 2
        border.color: ar.tint
        opacity: 0.9
        Rectangle {
            anchors.centerIn: parent
            width: parent.width * 0.62; height: width; radius: width / 2
            gradient: Gradient {
                GradientStop { position: 0; color: "#e8fbff" }
                GradientStop { position: 1; color: ar.tint }
            }
            SequentialAnimation on opacity {
                loops: Animation.Infinite
                running: ar.visible
                NumberAnimation { to: 0.55; duration: ar.active ? 380 : 1600; easing.type: Easing.InOutSine }
                NumberAnimation { to: 1; duration: ar.active ? 380 : 1600; easing.type: Easing.InOutSine }
            }
        }
    }
}
