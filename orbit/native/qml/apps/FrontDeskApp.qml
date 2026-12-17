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

    ScreenHead { title: "Front desk"; Pill { text: fd.stationUp ? "Badge station ready" : "Badge station offline"; tone: fd.stationUp ? "success" : "warn"; dot: true; anchors.verticalCenter: parent.verticalCenter } }

    Row {
        width: parent.width
        spacing: 14
        Repeater {
            model: [
                { icon: "user", color: "#f08a4b", t: "Print badges", s: "Search a guest, preview, print on the Pantum", f: "badges" },
                { icon: "spark", color: "#6c7cff", t: "Walk-in", s: "Ask Orbit to add a walk-in guest", f: "walkin" },
                { icon: "whatsapp", color: "#1fae55", t: "Message guest", s: "Open WhatsApp", f: "wa" }
            ]
            Card {
                required property var modelData
                width: (fd.innerWidth - 28) / 3
                height: 132
                Column {
                    x: 18; y: 18
                    width: parent.width - 36
                    spacing: 10
                    Rectangle { width: 44; height: 44; radius: 13; color: modelData.color; Icon { anchors.centerIn: parent; name: modelData.icon; size: 22; color: "#ffffff" } }
                    Txt { text: modelData.t; font.weight: Font.DemiBold; font.pixelSize: Theme.tMd }
                    Txt { width: parent.width; text: modelData.s; color: Theme.text2; font.pixelSize: Theme.tXs; lines: 2 }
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
    Repeater {
        model: fd.todayEvents
        Card {
            required property var modelData
            width: fd.innerWidth
            height: 64
            RowLayout {
                anchors.fill: parent
                anchors.margins: 14
                spacing: 12
                Pill { text: modelData.status; tone: modelData.status === "live" ? "success" : "accent"; dot: modelData.status === "live"; pulse: true }
                Txt { Layout.fillWidth: true; text: modelData.title; lines: 1; font.weight: Font.Medium }
                Txt { text: T.fmtTime(modelData.startsAt) + (modelData.venue ? " · " + modelData.venue : ""); color: Theme.text2; font.pixelSize: Theme.tSm; lines: 1; Layout.maximumWidth: 320 }
            }
            Press { onClicked: Sys.open("work", "/events/" + modelData.id) }
        }
    }
    Empty { visible: !fd.todayEvents.length; text: "No events today."; icon: "events" }
}
