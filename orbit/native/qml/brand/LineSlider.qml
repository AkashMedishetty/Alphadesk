import QtQuick
import Orbit

// A monoline track with a round cap and a blue dot (the mark's stroke + dot). Horizontal by default.
Item {
    id: sl
    property real value: 0.5          // 0..1
    property bool vertical: false
    property real thickness: 6
    property real dot: 22
    property color fill: Theme.strong
    signal moved(real value)
    implicitWidth: vertical ? dot + 8 : 200
    implicitHeight: vertical ? 200 : dot + 8
    readonly property real span: (vertical ? height : width) - dot
    readonly property real pos: dot / 2 + value * span

    Rectangle { // track
        x: sl.vertical ? (sl.width - sl.thickness) / 2 : sl.dot / 2 - sl.thickness / 2
        y: sl.vertical ? sl.dot / 2 - sl.thickness / 2 : (sl.height - sl.thickness) / 2
        width: sl.vertical ? sl.thickness : sl.span + sl.thickness
        height: sl.vertical ? sl.span + sl.thickness : sl.thickness
        radius: sl.thickness / 2
        color: Theme.surface3
    }
    Rectangle { // filled part, from the start (bottom when vertical)
        x: sl.vertical ? (sl.width - sl.thickness) / 2 : sl.dot / 2 - sl.thickness / 2
        y: sl.vertical ? sl.height - sl.pos - sl.thickness / 2 : (sl.height - sl.thickness) / 2
        width: sl.vertical ? sl.thickness : sl.pos - sl.dot / 2 + sl.thickness
        height: sl.vertical ? sl.pos - sl.dot / 2 + sl.thickness : sl.thickness
        radius: sl.thickness / 2
        color: sl.fill
    }
    Rectangle { // the dot
        width: sl.dot * (ma.pressed ? 1.18 : 1)
        height: width
        radius: width / 2
        x: (sl.vertical ? sl.width / 2 : sl.pos) - width / 2
        y: (sl.vertical ? sl.height - sl.pos : sl.height / 2) - height / 2
        color: Theme.accent
        Behavior on width { NumberAnimation { duration: Theme.fast; easing.type: Easing.OutBack } }
    }
    MouseArea {
        id: ma
        anchors.fill: parent
        anchors.margins: -10
        preventStealing: true
        function set(mx, my) {
            var v = sl.vertical ? (sl.height - (my - 10) - sl.dot / 2) / sl.span : ((mx - 10) - sl.dot / 2) / sl.span;
            sl.value = Math.max(0, Math.min(1, v));
            sl.moved(sl.value);
        }
        onPressed: function (e) { set(e.x, e.y); }
        onPositionChanged: function (e) { if (pressed) set(e.x, e.y); }
    }
}
