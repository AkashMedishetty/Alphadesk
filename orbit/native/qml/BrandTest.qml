import QtQuick
import Orbit

// Test page (ORBIT_BRANDTEST=1): master SVG vs PheMark, and animation frames.
Rectangle {
    color: Theme.warm
    Column {
        x: 30; y: 24
        spacing: 18
        Row {
            spacing: 40
            Column { spacing: 6; MonoLabel { text: "master svg" } Image { source: "qrc:/Orbit/brand/svg/phe-mark-twotone.svg"; width: 380; height: 380 * 159.84 / 438.99; sourceSize.width: 760 } }
            Column { spacing: 6; MonoLabel { text: "phemark (rest)" } PheMark { width: 380 } }
        }
        Row {
            spacing: 24
            Repeater {
                model: [["draw-drop", 0.9], ["draw-drop", 1.6], ["draw-drop", 2.6], ["dot-run", 1.6], ["breathe", 1.0]]
                Column {
                    required property var modelData
                    spacing: 6
                    MonoLabel { text: modelData[0] + " " + modelData[1] + "s" }
                    PheMark { width: 160; preset: modelData[0]; t: modelData[1] }
                }
            }
        }
        Row {
            spacing: 30
            Toggle { checked: false }
            Toggle { checked: true }
            LineSlider { width: 220; value: 0.6 }
            DotLoader { anchors.verticalCenter: parent.verticalCenter }
            Goo { width: 220; height: 60; color: Theme.violet; shapes: [{ x1: 20, y1: 30, x2: 20, y2: 30, r: 12 }, { x1: 52, y1: 30, x2: 52, y2: 30, r: 12 }, { x1: 110, y1: 30, x2: 190, y2: 30, r: 16 }] }
        }
    }
}
