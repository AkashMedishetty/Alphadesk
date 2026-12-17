import QtQuick
import Orbit

// The Orbit mark: ring, core, satellite.
Canvas {
    property int size: 30
    width: size
    height: size
    property color a: Theme.accent
    property color t: Theme.text
    onAChanged: requestPaint()
    onTChanged: requestPaint()
    onPaint: {
        var c = getContext("2d");
        c.reset();
        var k = size / 64;
        c.lineWidth = 3.5 * k;
        c.strokeStyle = a;
        c.beginPath(); c.arc(32 * k, 32 * k, 21 * k, 0, Math.PI * 2); c.stroke();
        c.fillStyle = t; c.beginPath(); c.arc(32 * k, 32 * k, 8.5 * k, 0, Math.PI * 2); c.fill();
        c.fillStyle = a; c.beginPath(); c.arc(50.5 * k, 20.5 * k, 5 * k, 0, Math.PI * 2); c.fill();
    }
}
