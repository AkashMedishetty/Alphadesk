import QtQuick
import QtQuick.Shapes
import Orbit

// One slide from Docs.openPptx, drawn at its design width (960 px) and scaled to `width`.
// Colours here are the deck's own (slide content), not the Orbit theme.
Item {
    id: sl
    property var slide: null
    property real ratio: 16 / 9
    property real designW: 960
    readonly property real designH: designW / ratio
    property bool thumb: false          // smaller pictures for sorter / filmstrip
    height: width / ratio
    clip: true

    Item {
        id: canvas
        width: sl.designW
        height: sl.designH
        scale: sl.width / sl.designW
        transformOrigin: Item.TopLeft
        Rectangle { anchors.fill: parent; color: sl.slide && sl.slide.bg ? sl.slide.bg : "white" }
        Image {
            anchors.fill: parent
            visible: !!(sl.slide && sl.slide.bgImage)
            source: visible ? sl.slide.bgImage : ""
            sourceSize.width: sl.thumb ? 320 : 1600
            fillMode: Image.PreserveAspectCrop
            asynchronous: true
        }
        Repeater {
            model: sl.slide ? sl.slide.items : []
            Item {
                id: it
                required property var modelData
                readonly property var d: modelData
                x: d.x * sl.designW
                y: d.y * sl.designH
                width: Math.max(1, d.w * sl.designW)
                height: Math.max(1, d.h * sl.designH)
                rotation: d.rot || 0

                // ── shape body
                Rectangle {
                    visible: it.d.type === "sp" && it.d.geom !== "ellipse" && it.d.geom !== "line" && !!(it.d.fill || it.d.line)
                    anchors.fill: parent
                    color: it.d.fill || "transparent"
                    border.width: it.d.line ? it.d.lineW : 0
                    border.color: it.d.line || "transparent"
                    radius: it.d.geom === "roundRect" ? Math.min(width, height) * (it.d.radius || 0.1667) : 0
                }
                Shape {
                    visible: it.d.type === "sp" && it.d.geom === "line"
                    anchors.fill: parent
                    ShapePath {
                        fillColor: "transparent"
                        strokeColor: it.d.line || "black"
                        strokeWidth: it.d.lineW || 1
                        capStyle: ShapePath.RoundCap
                        startX: it.d.flipH ? it.width : 0
                        startY: it.d.flipV ? it.height : 0
                        PathLine { x: it.d.flipH ? 0 : it.width; y: it.d.flipV ? 0 : it.height }
                    }
                }
                Shape {
                    visible: it.d.type === "sp" && it.d.geom === "ellipse"
                    anchors.fill: parent
                    ShapePath {
                        fillColor: it.d.fill || "transparent"
                        strokeColor: it.d.line || "transparent"
                        strokeWidth: it.d.line ? it.d.lineW : 0
                        PathAngleArc { centerX: it.width / 2; centerY: it.height / 2; radiusX: it.width / 2; radiusY: it.height / 2; startAngle: 0; sweepAngle: 360 }
                    }
                }
                // ── text
                Text {
                    visible: !!it.d.html
                    x: it.d.insets ? it.d.insets[0] : 0
                    y: it.d.insets ? it.d.insets[1] : 0
                    width: it.width - (it.d.insets ? it.d.insets[0] + it.d.insets[2] : 0)
                    height: it.height - (it.d.insets ? it.d.insets[1] + it.d.insets[3] : 0)
                    text: it.d.html || ""
                    textFormat: Text.RichText
                    wrapMode: it.d.wrap === false ? Text.NoWrap : Text.Wrap
                    verticalAlignment: it.d.anchor === "ctr" ? Text.AlignVCenter : it.d.anchor === "b" ? Text.AlignBottom : Text.AlignTop
                    font.family: Theme.sans
                    lineHeight: 1.0
                }
                // ── picture
                Image {
                    visible: it.d.type === "pic"
                    anchors.fill: parent
                    source: visible && it.d.src ? it.d.src : ""
                    sourceSize.width: sl.thumb ? 280 : Math.min(2048, Math.round(it.width * 2))
                    fillMode: Image.Stretch
                    asynchronous: true
                    smooth: true
                }
                Rectangle {
                    visible: it.d.type === "pic" && !it.d.src || it.d.type === "placeholder"
                    anchors.fill: parent
                    color: Qt.rgba(0.5, 0.5, 0.5, 0.12)
                    border.width: 1
                    border.color: Qt.rgba(0.5, 0.5, 0.5, 0.4)
                    radius: 8
                    Text { anchors.centerIn: parent; text: it.d.label || "Picture"; color: Qt.rgba(0.4, 0.4, 0.4, 1); font.family: Theme.sans; font.pixelSize: 18 }
                }
                // ── table
                Column {
                    visible: it.d.type === "table"
                    width: parent.width
                    Repeater {
                        model: it.d.type === "table" ? it.d.rows : []
                        Row {
                            id: trow
                            required property var modelData
                            required property int index
                            Repeater {
                                model: trow.modelData.cells
                                Rectangle {
                                    id: tc
                                    required property var modelData
                                    required property int index
                                    width: it.width * (it.d.cols[tc.index] || 0)
                                    height: Math.max(trow.modelData.h * sl.designH, ctext.implicitHeight + 12)
                                    color: modelData.fill || (trow.index === 0 ? it.d.accent : (trow.index % 2 ? it.d.accentSoft : Qt.lighter(it.d.accentSoft, 1.04)))
                                    border.width: 1
                                    border.color: "white"
                                    Text {
                                        id: ctext
                                        x: 10; width: parent.width - 20
                                        anchors.verticalCenter: parent.verticalCenter
                                        text: tc.modelData.text
                                        wrapMode: Text.Wrap
                                        color: trow.index === 0 ? "white" : it.d.ink
                                        font.family: Theme.sans
                                        font.pixelSize: it.d.fontPx
                                        font.weight: trow.index === 0 ? Font.Medium : Font.Normal
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}
