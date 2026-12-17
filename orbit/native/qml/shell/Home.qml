import QtQuick
import QtQuick.Layouts
import Orbit
import "../js/derive.js" as D
import "../js/time.js" as T

// Home. Left: the day — greeting, "Next on the run of show", what waits on you, agents at work.
// Right: scenes and apps. Bottom: the dock. Everything settles in on arrival.
Item {
    id: home
    readonly property date nowD: new Date(Store.now)
    readonly property var needs: D.needsYou(Store.approvals, Store.inbox, Store.reminders, nowD)
    readonly property var timeline: D.todayTimeline(Store.events, Store.runsheet, Store.reminders, nowD)
    readonly property var upcoming: timeline.filter(function (t) { return !t.done && Date.parse(t.at) >= Store.now - 15 * 60000; }).slice(0, 3)
    readonly property var liveEvent: Store.events.filter(function (e) { return e.status === "live"; })[0]
    readonly property var focus2: liveEvent ? D.dayOfFocus(Store.runsheet.filter(function (r) { return r.eventId === home.liveEvent.id; }), Store.now) : null
    readonly property int agentsRunning: Store.liveSessions.length
    readonly property var gridApps: Sys.apps.filter(function (a) { return a.id !== "settings" || true; })
    function badgeFor(id) {
        switch (id) {
        case "work": return Store.pendingApprovals.length;
        case "inbox": return Store.unreadInbox;
        case "agents": return Store.waitingSessions;
        case "reminders": return Store.dueReminders;
        }
        return 0;
    }
    function arrive() { r1.play(); r2.play(); r3.play(); r4.play(); r5.play(); r6.play(); }
    onVisibleChanged: if (visible) arrive()
    Component.onCompleted: arrive()

    readonly property bool port: Sys.portrait
    Flickable {
    id: flick
    anchors.fill: parent
    anchors.bottomMargin: 100 + (Media.active ? 76 : 0)   // room for the mini player
    clip: true
    contentHeight: Math.max(height, appsCol.y + appsCol.height + 24, dayCol.y + dayCol.height + 24)
    boundsBehavior: Flickable.StopAtBounds
    // ── left: the day ──
    Column {
        id: dayCol
        x: home.port ? 32 : 56; y: home.port ? 20 : 26
        width: home.port ? home.width - 64 : 392
        spacing: 18
        Reveal {
            id: r1
            width: parent.width
            height: greet.implicitHeight
            Column {
                id: greet
                spacing: 6
                MonoLabel { text: T.fmtLongDate(home.nowD); color: Theme.text2 }
                Txt {
                    width: dayCol.width
                    text: T.greeting(home.nowD) + (Store.me ? ", " + Store.me.user.name.split(" ")[0] : "") + "."
                    font.pixelSize: 34; font.weight: Font.Medium; font.letterSpacing: -1.2
                    lines: 2
                }
            }
        }
        Reveal {
            id: r2
            delay: 60
            width: parent.width
            height: show.height
            visible: !!Store.token
            Card {
                id: show
                width: dayCol.width
                height: sc.implicitHeight + 36
                Column {
                    id: sc
                    x: 20; y: 18
                    width: parent.width - 40
                    spacing: 12
                    RowLayout {
                        width: parent.width
                        Txt { Layout.fillWidth: true; text: "Next on the run of show →"; font.pixelSize: Theme.tSm + 1; color: Theme.text2 }
                        Pill { visible: !!home.liveEvent; text: "Live"; tone: "accent"; dot: true; pulse: true }
                    }
                    Txt { visible: !!home.liveEvent; width: parent.width; text: home.liveEvent ? home.liveEvent.title : ""; font.pixelSize: Theme.tMd; font.weight: Font.Medium; lines: 1 }
                    // current cue: a monoline with the dot at how far through it we are
                    Item {
                        visible: !!(home.focus2 && home.focus2.current)
                        width: parent.width
                        height: 34
                        readonly property var cur: home.focus2 ? home.focus2.current : null
                        readonly property real frac: cur && cur.durationMin ? Math.max(0, Math.min(1, (Store.now - D.runAt(cur)) / (cur.durationMin * 60000))) : 0.5
                        Txt { text: parent.cur ? parent.cur.title : ""; font.pixelSize: Theme.tSm + 1; font.weight: Font.Medium; lines: 1; width: parent.width }
                        Rectangle { y: 26; width: parent.width; height: 4; radius: 2; color: Theme.surface3 }
                        Rectangle { y: 26; width: Math.max(4, parent.width * parent.frac); height: 4; radius: 2; color: Theme.strong }
                        Rectangle { x: parent.width * parent.frac - 6; y: 22; width: 12; height: 12; radius: 6; color: Theme.accent }
                    }
                    Repeater {
                        model: home.upcoming
                        RowLayout {
                            required property var modelData
                            width: sc.width
                            spacing: 14
                            MonoLabel { Layout.preferredWidth: 64; text: T.fmtTime(modelData.at); color: Theme.accent; font.pixelSize: 12 }
                            Txt { Layout.fillWidth: true; text: modelData.title; lines: 1; font.pixelSize: Theme.tSm + 1 }
                        }
                    }
                    Txt { visible: !home.upcoming.length && !home.liveEvent; text: "Nothing else on the run of show today."; color: Theme.text3; font.pixelSize: Theme.tSm + 1 }
                }
                MouseArea { anchors.fill: parent; onClicked: home.liveEvent ? Sys.open("work", "/events/" + home.liveEvent.id + "/live") : Sys.open("work", "/") }
            }
        }
        Reveal {
            id: r3
            delay: 120
            width: parent.width
            height: 84
            visible: !!Store.token
            Row {
                spacing: 10
                Repeater {
                    model: [
                        { n: home.needs.approvals, label: "Approvals", route: "/approvals" },
                        { n: home.needs.urgent, label: "Urgent", route: "/inbox?f=urgent" },
                        { n: home.needs.due, label: "Due soon", route: "/reminders" }
                    ]
                    Card {
                        required property var modelData
                        width: (dayCol.width - 20) / 3
                        height: 84
                        Column {
                            x: 16; y: 14
                            spacing: 4
                            Txt { text: modelData.n; font.pixelSize: 30; font.weight: Font.Medium; font.letterSpacing: -1; color: modelData.n ? Theme.text : Theme.text3 }
                            Row {
                                spacing: 6
                                Dot { visible: modelData.n > 0; tone: "accent"; size: 6; anchors.verticalCenter: parent.verticalCenter }
                                MonoLabel { text: modelData.label }
                            }
                        }
                        Press { onClicked: Sys.open("work", modelData.route) }
                    }
                }
            }
        }
        Reveal {
            id: r4
            delay: 180
            width: parent.width
            height: 26
            visible: !!Store.token
            Row {
                spacing: 12
                DotLoader { visible: home.agentsRunning > 0; size: 6; anchors.verticalCenter: parent.verticalCenter }
                Txt { text: home.agentsRunning ? home.agentsRunning + " agent" + (home.agentsRunning === 1 ? "" : "s") + " at work" : "No agents running"; color: Theme.text2; font.pixelSize: Theme.tSm + 1; anchors.verticalCenter: parent.verticalCenter }
                Txt { text: "Open →"; color: Theme.accent; font.pixelSize: Theme.tSm + 1; anchors.verticalCenter: parent.verticalCenter; MouseArea { anchors.fill: parent; anchors.margins: -10; onClicked: Sys.open("agents") } }
            }
        }
    }

    // ── right: scenes and apps ──
    Column {
        id: appsCol
        x: home.port ? 32 : dayCol.x + dayCol.width + 56
        y: home.port ? dayCol.y + dayCol.height + 28 : 30
        width: home.port ? home.width - 64 : home.width - x - 44
        spacing: 16
        Reveal {
            id: r5
            delay: 90
            width: parent.width
            height: 64
            Column {
                spacing: 10
                MonoLabel { text: "Scene" }
                Flickable {
                    width: appsCol.width
                    height: 38
                    contentWidth: sceneRow.implicitWidth
                    clip: true
                    boundsBehavior: Flickable.StopAtBounds
                    Row {
                        id: sceneRow
                        spacing: 8
                        Repeater {
                            model: Sys.scenes
                            Chip { required property var modelData; text: modelData.name; checked: Sys.scene === modelData.id; onClicked: Sys.setScene(modelData.id) }
                        }
                    }
                }
            }
        }
        Reveal {
            id: r6
            delay: 150
            width: parent.width
            height: grid.height + 24
            Column {
                spacing: 12
                MonoLabel { text: "Apps" }
                Grid {
                    id: grid
                    width: appsCol.width
                    columns: Math.max(3, Math.floor(width / 96))
                    columnSpacing: Math.max(0, (width - columns * 90) / Math.max(1, columns - 1))
                    rowSpacing: 14
                    Repeater {
                        model: Sys.apps
                        AppIcon {
                            required property var modelData
                            app: modelData
                            badge: home.badgeFor(modelData.id)
                            opacity: modelData.needsHub && !Store.token ? 0.4 : 1
                            onClicked: Sys.open(modelData.id)
                            onPressAndHold: { menu.app = modelData; menu.at = mapToItem(home, width / 2, height / 2); }
                        }
                    }
                }
            }
        }
    }

    }

    Dock {
        anchors.horizontalCenter: parent.horizontalCenter
        anchors.bottom: parent.bottom
        anchors.bottomMargin: 18
        badgeFor: home.badgeFor
    }

    // long-press menu on an app: open, or open beside the app you were using
    Item {
        id: menu
        property var app: null
        property point at: Qt.point(0, 0)
        anchors.fill: parent
        visible: !!app
        z: 20
        MouseArea { anchors.fill: parent; onClicked: menu.app = null }
        Rectangle {
            x: Math.max(16, Math.min(parent.width - width - 16, menu.at.x - width / 2))
            y: Math.max(16, Math.min(parent.height - height - 16, menu.at.y + 40))
            width: 220
            height: mc.implicitHeight + 12
            radius: Theme.rLg
            color: Theme.surface
            border.width: 1
            border.color: Theme.line2
            scale: menu.visible ? 1 : 0.9
            Behavior on scale { NumberAnimation { duration: Theme.med; easing.type: Easing.OutBack } }
            Column {
                id: mc
                y: 6
                width: parent.width
                Repeater {
                    model: menu.app ? ([{ t: "Open", k: "open" }].concat(menu.app.kind === "qml" && Sys.running.length && Sys.recents[0] !== menu.app.id ? [{ t: "Open beside " + (Sys.appById(Sys.recents[0]) || { name: "" }).name, k: "split" }] : [])) : []
                    Item {
                        required property var modelData
                        width: mc.width
                        height: 46
                        Row {
                            x: 16
                            anchors.verticalCenter: parent.verticalCenter
                            spacing: 10
                            Dot { tone: modelData.k === "split" ? "accent" : "strong"; anchors.verticalCenter: parent.verticalCenter }
                            Txt { text: modelData.t; font.pixelSize: Theme.tSm + 1; anchors.verticalCenter: parent.verticalCenter }
                        }
                        MouseArea {
                            anchors.fill: parent
                            onClicked: {
                                var id = menu.app.id;
                                menu.app = null;
                                if (modelData.k === "split") { Sys.app = Sys.recents[0]; Sys.openSplit(id); }
                                else Sys.open(id);
                            }
                        }
                    }
                }
            }
        }
    }
}
