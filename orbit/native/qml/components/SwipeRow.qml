import QtQuick
import QtQuick.Layouts
import Orbit
import "../js/time.js" as T

// A reminder row: swipe right past 80 px to complete (Reminders.svelte `swipe`).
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
        color: Theme.successSoft
        Icon { x: 20; anchors.verticalCenter: parent.verticalCenter; name: "check"; size: 18; stroke: 2.4; color: Theme.success }
    }
    Rectangle {
        id: face
        width: parent.width
        height: parent.height
        color: Theme.surface
        Behavior on x { enabled: !drag.active; NumberAnimation { duration: 160; easing.type: Easing.OutCubic } }
        Row1 {
            id: row
            last: w.last
            tappable: false
            Check { on: w.reminder.done; onClicked: Store.toggleReminder(w.reminder) }
            Column {
                Layout.fillWidth: true
                spacing: 2
                opacity: w.reminder.done ? 0.55 : 1
                Txt { width: parent.width; text: w.reminder.text; lines: 2; font.weight: Font.Medium; font.strikeout: w.reminder.done }
                Txt {
                    width: parent.width
                    lines: 1
                    color: w.group === "overdue" ? Theme.urgent : Theme.text2
                    font.pixelSize: Theme.tSm
                    text: (w.group === "today" || w.group === "overdue" ? T.fmtTime(w.reminder.dueAt) : T.fmtDay(w.reminder.dueAt) + " · " + T.fmtTime(w.reminder.dueAt))
                          + (!w.reminder.done ? " · " + T.relative(w.reminder.dueAt, Store.now) : "")
                          + (w.reminder.repeat ? " · ↻ " + w.reminder.repeat : "")
                          + (w.reminder.eventId && Store.events_[w.reminder.eventId] ? " · " + Store.events_[w.reminder.eventId].title : "")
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
