import QtQuick
import QtQuick.Layouts
import Orbit
import "../js/time.js" as T

// Front desk: today's events at a glance, quick check-in notes and the badge station
// (the badge kiosk runs in a Chromium window — badge printing stays web, as planned).
Screen {
    id: fd
    gap: Theme.s5
    property bool stationUp: false
    readonly property string stationUrl: Native.env("ORBIT_BADGES_URL") || "http://127.0.0.1:7300/"
    Timer { interval: 10000; running: fd.visible; repeat: true; triggeredOnStart: true
            onTriggered: Store.request(fd.stationUrl, "GET", undefined, {}, 4000).then(function () { fd.stationUp = true; }, function (e) { fd.stationUp = e.status > 0; }) }
    readonly property var todayEvents: Store.events.filter(function (e) { return e.status !== "cancelled" && T.dayKey(e.startsAt) === T.dayKey(Store.now); })

    ScreenHead { title: "Front desk"; Item { width: stP.width; height: 44; Pill { id: stP; text: fd.stationUp ? "Badge station ready" : "Badge station offline"; tone: fd.stationUp ? "accent" : "warn"; dot: true; pulse: !fd.stationUp; anchors.verticalCenter: parent.verticalCenter } } }

    Grid {
        id: tiles
        width: parent.width
        columns: fd.innerWidth >= 600 ? 3 : 1
        spacing: 10
        Repeater {
            model: [
                { icon: "user", t: "Print badges", s: "Search a guest, preview, print on the Pantum", f: "badges" },
                { icon: "spark", t: "Walk-in", s: "Ask Orbit to add a walk-in guest", f: "walkin" },
                { icon: "whatsapp", t: "Message a guest", s: "Open WhatsApp", f: "wa" }
            ]
            Card {
                required property var modelData
                required property int index
                width: (fd.innerWidth - (tiles.columns - 1) * 10) / tiles.columns
                height: tiles.columns === 1 ? 76 : 140
                color: index === 0 ? Theme.strong : Theme.surface
                border.width: index === 0 ? 0 : 1
                Rectangle {
                    x: 18; y: tiles.columns === 1 ? 17 : 20
                    width: 42; height: 42; radius: 21
                    color: index === 0 ? Theme.strongInk : Theme.strongSoft
                    Icon { anchors.centerIn: parent; name: modelData.icon; size: 20; color: Theme.strong }
                }
                Column {
                    x: tiles.columns === 1 ? 76 : 18
                    y: tiles.columns === 1 ? (parent.height - height) / 2 : 76
                    width: parent.width - x - 18
                    spacing: 3
                    Txt { text: modelData.t; font.weight: Font.Medium; font.pixelSize: Theme.tMd; color: index === 0 ? Theme.strongInk : Theme.text }
                    Txt { width: parent.width; text: modelData.s; color: index === 0 ? Theme.strongInk : Theme.text2; opacity: index === 0 ? 0.8 : 1; font.pixelSize: Theme.tXs + 1; lines: 2 }
                }
                Press {
                    onClicked: {
                        if (modelData.f === "badges") Store.device("POST", "/apps/show", { app: "badges" }).then(null, function (e) { Store.toast("urgent", e.message); });
                        else if (modelData.f === "walkin") { Sys.open("work"); Store.ask("Add a walk-in guest for today's event: "); }
                        else Store.showApp("whatsapp");
                    }
                }
            }
        }
    }

    SectionHead { title: "Today's events" }
    Card {
        visible: fd.todayEvents.length > 0
        width: fd.innerWidth
        implicitHeight: evCol.implicitHeight
        Column {
            id: evCol
            width: parent.width
            Repeater {
                model: fd.todayEvents
                Row1 {
                    required property var modelData
                    required property int index
                    last: index === fd.todayEvents.length - 1
                    onClicked: Sys.open("work", "/events/" + modelData.id)
                    MonoLabel { Layout.preferredWidth: 64; text: T.fmtTime(modelData.startsAt); color: Theme.accent }
                    Column {
                        Layout.fillWidth: true
                        spacing: 2
                        Txt { width: parent.width; text: modelData.title; lines: 1; font.weight: Font.Medium }
                        Txt { visible: !!modelData.venue; width: parent.width; text: modelData.venue || ""; color: Theme.text2; font.pixelSize: Theme.tSm; lines: 1 }
                    }
                    Pill { text: modelData.status; tone: modelData.status === "live" ? "accent" : "strong"; dot: modelData.status === "live"; pulse: true }
                }
            }
        }
    }
    Empty { visible: !fd.todayEvents.length; text: "No events today." }
}
