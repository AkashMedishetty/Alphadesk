import QtQuick
import QtQuick.Layouts
import Orbit
import "../js/labels.js" as L
import "../js/time.js" as T

// An agent session: title and state, the last lines of its log in DM Mono, when and what it cost.
// Working sessions show the hopping dots.
Card {
    id: sc
    property var session
    property bool compact: false
    readonly property bool active: session.state === "running" || session.state === "starting"
    readonly property var lines: (session.recent || []).slice(compact ? -1 : -3)
    implicitHeight: col.implicitHeight + 32
    Column {
        id: col
        x: 18; y: 16
        width: sc.width - 36
        spacing: 10
        RowLayout {
            width: parent.width
            spacing: 10
            Icon { name: sc.session.source === "claude-code" ? "terminal" : "sessions"; size: 17; color: Theme.strong }
            Txt { Layout.fillWidth: true; text: sc.session.title; lines: 1; font.weight: Font.Medium; font.pixelSize: Theme.tSm + 1 }
            Pill { text: sc.session.state; tone: L.SESSION_TONE[sc.session.state] || ""; dot: sc.active; pulse: sc.active }
        }
        Column {
            visible: sc.lines.length > 0
            width: parent.width
            spacing: 3
            Repeater {
                model: sc.lines
                Txt {
                    required property var modelData
                    required property int index
                    width: parent.width
                    text: modelData
                    lines: 1
                    font.family: Theme.mono
                    font.pixelSize: Theme.tXs
                    color: index === sc.lines.length - 1 ? Theme.text2 : Theme.text3
                }
            }
        }
        RowLayout {
            width: parent.width
            spacing: 10
            DotLoader { visible: sc.active; size: 5 }
            MonoLabel { Layout.fillWidth: true; text: T.relative(sc.session.updatedAt, Store.now) }
            MonoLabel { visible: sc.session.costUsd !== undefined && sc.session.costUsd !== null; text: "$" + Number(sc.session.costUsd || 0).toFixed(2) }
        }
    }
    Press { onClicked: Store.go("/sessions/" + sc.session.id) }
}
