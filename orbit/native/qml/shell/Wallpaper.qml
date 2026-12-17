import QtQuick
import Orbit

// Static Orbit wallpaper: deep gradient + faint orbit rings (painted once).
Rectangle {
    id: w
    property real dim: 0
    gradient: Gradient {
        GradientStop { position: 0.0; color: "#0d1020" }
        GradientStop { position: 0.55; color: "#0b0d14" }
        GradientStop { position: 1.0; color: "#160f24" }
    }
    Canvas {
        anchors.fill: parent
        property bool dark: true
        onDarkChanged: requestPaint()
        onWidthChanged: requestPaint()
        onPaint: {
            var c = getContext("2d");
            c.reset();
            var cx = width * 0.78, cy = height * 0.3;
            c.lineWidth = 1.2;
            for (var i = 0; i < 5; i++) {
                c.strokeStyle = dark ? "rgba(142,157,255," + (0.10 - i * 0.016) + ")" : "rgba(65,87,236," + (0.10 - i * 0.016) + ")";
                c.beginPath();
                c.ellipse(cx - (140 + i * 95), cy - (90 + i * 60), 2 * (140 + i * 95), 2 * (90 + i * 60));
                c.stroke();
            }
            c.fillStyle = dark ? "rgba(142,157,255,0.35)" : "rgba(65,87,236,0.35)";
            c.beginPath(); c.arc(cx + 140 * 0.75, cy - 90 * 0.66, 5, 0, Math.PI * 2); c.fill();
            c.beginPath(); c.arc(cx - 235 * 0.9, cy + 150 * 0.45, 3.5, 0, Math.PI * 2); c.fill();
        }
    }
    Rectangle { anchors.fill: parent; color: "black"; opacity: w.dim }
}
