import QtQuick
import Orbit

// One reminders group (Overdue / Today / Upcoming / Done), paged by 100.
Column {
    id: g
    property string k
    property string label
    property var items: []
    property int limit: 100
    signal remove(var r)
    readonly property var visibleItems: items.slice(0, limit)
    visible: items.length > 0
    spacing: 10
    SectionHead { title: g.label + " · " + g.items.length; titleColor: g.k === "overdue" ? Theme.urgent : Theme.text3 }
    Card {
        width: g.width
        implicitHeight: rl.implicitHeight
        clip: true
        Column {
            id: rl
            width: parent.width
            Repeater {
                model: g.visibleItems
                SwipeRow {
                    required property var modelData
                    required property int index
                    reminder: modelData
                    group: g.k
                    last: index === g.visibleItems.length - 1
                    onRemove: g.remove(modelData)
                }
            }
        }
    }
    Btn {
        visible: g.items.length > g.limit
        kind: "ghost"; small: true
        text: "Show " + Math.min(100, g.items.length - g.limit) + " more"
        onClicked: g.limit += 100
    }
}
