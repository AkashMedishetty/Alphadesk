import QtQuick

Canvas {
    property int strength: 100
    property color color: "white"
    width: 16; height: 12
    onStrengthChanged: requestPaint()
    onColorChanged: requestPaint()
    onPaint: {
        var c = getContext("2d");
        c.reset();
        var bars = strength < 0 ? 0 : strength > 66 ? 3 : strength > 33 ? 2 : 1;
        c.lineWidth = 1.7; c.lineCap = "round";
        for (var i = 0; i < 3; i++) {
            c.strokeStyle = color; c.globalAlpha = i < bars ? 1 : 0.3;
            c.beginPath(); c.arc(8, 11.5, 3 + i * 3.6, Math.PI * 1.25, Math.PI * 1.75); c.stroke();
        }
        c.globalAlpha = 1; c.fillStyle = color; c.beginPath(); c.arc(8, 11, 1.4, 0, Math.PI * 2); c.fill();
    }
}
