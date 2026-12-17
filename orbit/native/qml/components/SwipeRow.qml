import QtQuick
import QtQuick.Layouts
import Orbit
import "../js/time.js" as T

// A reminder row: swipe right past 80 px to complete. Times in DM Mono.
Item {
    id: w
    property var reminder
    property string group
    property bool last: false
    signal remove()
    width: parent ? parent.width : 0
    height: row.implicitHeight
    Rectangle {
        anchors.fill: parent
        visible: face.x > 1
        color: Theme.accentSoft
        Row {
            x: 22
            anchors.verticalCenter: parent.verticalCenter
            spacing: 10
            Icon { name: "check"; size: 18; stroke: 2.4; color: Theme.accent; anchors.verticalCenter: parent.verticalCenter }
            MonoLabel { text: w.reminder.done ? "Undo" : "Done"; color: Theme.accent; anchors.verticalCenter: parent.verticalCenter }
        }
    }
    Rectangle {
        id: face
        width: parent.width
        height: parent.height
        color: x > 1 ? Theme.surface : "transparent" // transparent at rest: the card's round corners show
        Behavior on x { enabled: !drag.active; NumberAnimation { duration: Theme.med; easing.type: Easing.OutBack } }
        Row1 {
            id: row
            last: w.last
            tappable: false
            Check { on: w.reminder.done; onClicked: Store.toggleReminder(w.reminder) }
            Column {
                Layout.fillWidth: true
                spacing: 4
                opacity: w.reminder.done ? 0.55 : 1
                Txt { width: parent.width; text: w.reminder.text; lines: 2; font.weight: Font.Medium; font.strikeout: w.reminder.done }
                Row {
                    width: parent.width
                    spacing: 8
                    MonoLabel {
                        id: when
                        text: (w.group === "today" || w.group === "overdue" ? T.fmtTime(w.reminder.dueAt) : T.fmtDay(w.reminder.dueAt) + " · " + T.fmtTime(w.reminder.dueAt))
                              + (!w.reminder.done ? " · " + T.relative(w.reminder.dueAt, Store.now) : "")
                        color: w.group === "overdue" ? Theme.urgent : Theme.accent
                        anchors.verticalCenter: parent.verticalCenter
                    }
                    Txt {
                        width: Math.max(0, parent.width - when.implicitWidth - 8)
                        lines: 1
                        color: Theme.text2
                        font.pixelSize: Theme.tSm
                        anchors.verticalCenter: parent.verticalCenter
                        text: (w.reminder.repeat ? "Repeats " + w.reminder.repeat : "")
                              + (w.reminder.repeat && w.reminder.eventId && Store.events_[w.reminder.eventId] ? " · " : "")
                              + (w.reminder.eventId && Store.events_[w.reminder.eventId] ? Store.events_[w.reminder.eventId].title : "")
                    }
                }
            }
            Btn { kind: "ghost"; icon: "trash"; iconSize: 17; onClicked: w.remove() }
        }
    }
    DragHandler {
        id: drag
        target: face
        xAxis.minimum: 0
        xAxis.maximum: 140
        yAxis.enabled: false
        acceptedDevices: PointerDevice.TouchScreen | PointerDevice.Stylus
        onActiveChanged: if (!active) { if (face.x > 80) Store.toggleReminder(w.reminder); face.x = 0; }
    }
}
