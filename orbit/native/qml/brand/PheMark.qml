import QtQuick
import QtQuick.Shapes
import Orbit
import "../js/phemotion.js" as PM

// The PhE mark, drawn from the brand kit's master geometry and played with its own choreography
// (draw-drop, dot-run, drop, breathe, pulse — exported from code/phe-logo.js; never retraced).
// Strokes in `color` (violet by default), dots in `dotColor` (electric blue).
Item {
    id: m
    property string preset: ""      // "" = the resting logo
    property real t: 0
    property bool loop: false
    property color color: Theme.dark ? Theme.warm : Theme.violet
    property color dotColor: Theme.dark ? "#4F86F7" : Theme.blue
    signal finished()
    readonly property var vb: PM.M.viewBox
    readonly property real k: width / vb[2]
    implicitWidth: 160
    height: width * vb[3] / vb[2]

    readonly property var frame: {
        if (!preset || !PM.M.presets[preset]) return null;
        var p = PM.M.presets[preset];
        return p.frames[Math.max(0, Math.min(p.frames.length - 1, Math.round(t * p.fps)))];
    }
    function play(name, looping) {
        preset = name;
        loop = !!looping;
        anim.duration = PM.M.presets[name].duration * 1000;
        anim.loops = loop ? Animation.Infinite : 1;
        anim.restart();
    }
    function stop() { anim.stop(); preset = ""; t = 0; }
    NumberAnimation { id: anim; target: m; property: "t"; from: 0; to: anim.duration / 1000; onFinished: m.finished() }

    function poly(i) {
        var s = PM.M.strokes[i], pts = s.pts, n = pts.length / 2 - 1;
        var a = 0, b = 1;
        if (frame) { a = frame[2 * i]; b = frame[2 * i + 1]; }
        if (b - a <= 1e-4) return [];
        var i0 = Math.floor(a * n), i1 = Math.ceil(b * n), out = [];
        for (var j = i0; j <= i1; j++) out.push(Qt.point(pts[2 * j] * k, pts[2 * j + 1] * k));
        return out;
    }

    Shape {
        id: shape
        anchors.fill: parent
        // Anti-aliasing: Qt's GPU curve renderer where available (Qt 6.6+, the tablet). Multisampled
        // layers stall freedreno, so they are opt-in only (ORBIT_MSAA_LAYERS=1).
        layer.enabled: Native.gpu && Native.env("ORBIT_MSAA_LAYERS") === "1"
        layer.samples: 4
        layer.smooth: true
        Component.onCompleted: {
            try { if (Shape.CurveRenderer !== undefined) shape.preferredRendererType = Shape.CurveRenderer; } catch (e) { }
        }
        ShapePath { strokeColor: m.color; strokeWidth: PM.M.stroke * m.k; fillColor: "transparent"; capStyle: ShapePath.RoundCap; joinStyle: ShapePath.RoundJoin; PathPolyline { path: m.poly(0) } }
        ShapePath { strokeColor: m.color; strokeWidth: PM.M.stroke * m.k; fillColor: "transparent"; capStyle: ShapePath.RoundCap; joinStyle: ShapePath.RoundJoin; PathPolyline { path: m.poly(1) } }
        ShapePath { strokeColor: m.color; strokeWidth: PM.M.stroke * m.k; fillColor: "transparent"; capStyle: ShapePath.RoundCap; joinStyle: ShapePath.RoundJoin; PathPolyline { path: m.poly(2) } }
        ShapePath { strokeColor: m.color; strokeWidth: PM.M.stroke * m.k; fillColor: "transparent"; capStyle: ShapePath.RoundCap; joinStyle: ShapePath.RoundJoin; PathPolyline { path: m.poly(3) } }
        ShapePath { strokeColor: m.color; strokeWidth: PM.M.stroke * m.k; fillColor: "transparent"; capStyle: ShapePath.RoundCap; joinStyle: ShapePath.RoundJoin; PathPolyline { path: m.poly(4) } }
    }

    // the three dots: [x, y, sx, sy, o, center] per dot, offsets in logo units from the rest position
    Repeater {
        model: PM.M.dots
        Rectangle {
            required property var modelData
            required property int index
            readonly property var q: m.frame ? m.frame.slice(10 + index * 6, 16 + index * 6) : [0, 0, 1, 1, 1, 0]
            readonly property real r: modelData.r
            readonly property real cx: modelData.x + q[0]
            readonly property real cy: (q[5] ? modelData.y : modelData.y + r - r * q[3]) + q[1]
            x: (cx - r * q[2]) * m.k
            y: (cy - r * q[3]) * m.k
            width: 2 * r * q[2] * m.k
            height: 2 * r * q[3] * m.k
            radius: Math.min(width, height) / 2
            opacity: q[4]
            color: m.dotColor
            antialiasing: true
        }
    }
}
