import QtQuick
import QtQuick.Layouts
import Orbit
import "../js/labels.js" as L
import "../js/time.js" as T

// client/src/components/SessionCard.svelte
Card {
    id: sc
    property var session
    property bool compact: false
    readonly property bool active: session.state === "running" || session.state === "starting"
    readonly property var lines: (session.recent || []).slice(compact ? -1 : -3)
    implicitHeight: col.implicitHeight + 28
    Column {
        id: col
        x: 14; y: 14
        width: sc.width - 28
        spacing: 8
        RowLayout {
            width: parent.width
            spacing: 8
            Icon { name: sc.session.source === "claude-code" ? "terminal" : "sessions"; size: 16; color: Theme.text3 }
            Txt { Layout.fillWidth: true; text: sc.session.title; lines: 1; font.weight: Font.DemiBold; font.pixelSize: Theme.tSm + 0.5 }
            Pill { text: sc.session.state; tone: L.SESSION_TONE[sc.session.state] || ""; dot: sc.active; pulse: sc.active }
        }
        Column {
            visible: sc.lines.length > 0
            width: parent.width
            spacing: 2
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
            Txt { Layout.fillWidth: true; text: T.relative(sc.session.updatedAt, Store.now); color: Theme.text3; font.pixelSize: Theme.tXs }
            Txt { visible: sc.session.costUsd !== undefined && sc.session.costUsd !== null; text: "$" + Number(sc.session.costUsd || 0).toFixed(2); color: Theme.text3; font.pixelSize: Theme.tXs }
        }
    }
    Press { onClicked: Store.go("/sessions/" + sc.session.id) }
}
