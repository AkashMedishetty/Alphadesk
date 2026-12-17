import QtQuick
import QtQuick.Layouts
import QtQuick.Controls.Basic
import Orbit
import "../js/labels.js" as L
import "../js/time.js" as T

// One agent session: goal, live log (history + streamed lines), message box, stop.
Item {
    id: s
    property string sessionId
    property var backAction: null
    readonly property var ses: Store.sessions_[sessionId]
    readonly property bool active: !!ses && (ses.state === "running" || ses.state === "starting" || ses.state === "waiting" || ses.state === "idle")
    readonly property var sourceLabel: ({ orbit: "Orbit agent", "claude-code": "Claude Code", external: "External" })
    readonly property var kindLabel: ({ status: "sys", text: "say", tool: "tool", tool_result: "out", error: "err", user: "you" })
    readonly property int pad: width >= 640 ? Theme.s7 : Theme.s5
    property bool loading: true
    property var seen: ({})
    property var unsub: null

    ListModel { id: lines }

    function keyOf(l) { return l.at + "|" + l.kind + "|" + l.text; }
    function add(batch) {
        for (var i = 0; i < batch.length; i++) {
            var l = batch[i];
            var k = keyOf(l);
            if (seen[k]) continue;
            seen[k] = true;
            var row = { at: l.at, kind: l.kind, text: l.text };
            if (!lines.count || lines.get(lines.count - 1).at <= l.at) lines.append(row);
            else {
                var lo = 0, hi = lines.count;
                while (lo < hi) { var mid = (lo + hi) >> 1; if (lines.get(mid).at <= l.at) lo = mid + 1; else hi = mid; }
                lines.insert(lo, row);
            }
        }
        while (lines.count > 400) { var d = lines.get(0); delete seen[keyOf(d)]; lines.remove(0); }
        if (log.stick) Qt.callLater(function () { log.positionViewAtEnd(); });
    }
    Component.onCompleted: {
        var sid = sessionId;
        unsub = Store.subscribeSession(sid, function (l) { s.add([l]); });
        Store.api("GET", "/sessions/" + sid + "/log").then(function (h) { s.add(Array.isArray(h) ? h : []); s.loading = false; }, function () { s.loading = false; });
    }
    Component.onDestruction: if (unsub) unsub()

    function sendMsg() {
        var t = msgIn.text.trim();
        if (!t) return;
        msgIn.text = "";
        Store.api("POST", "/sessions/" + sessionId + "/message", { text: t }).then(null, function (e) { msgIn.text = t; Store.toast("urgent", e.message); });
    }
    function stop() {
        Store.optimistic("sessions", sessionId, { state: "stopped" }, function () { return Store.api("POST", "/sessions/" + s.sessionId + "/stop"); }, "Could not stop session");
    }

    Column {
        id: top
        x: s.pad; y: Theme.s5
        width: s.width - 2 * s.pad
        spacing: 14
        BackHead {
            title: s.ses ? s.ses.title : "Session"
            sub: s.ses ? s.sourceLabel[s.ses.source] + (s.ses.costUsd !== undefined && s.ses.costUsd !== null ? " · $" + Number(s.ses.costUsd).toFixed(2) : "") : ""
            fallback: "/sessions"
            backAction: s.backAction
            Item { visible: !!s.ses; width: stP.width; height: 44; Pill { id: stP; text: s.ses ? s.ses.state : ""; tone: s.ses ? (L.SESSION_TONE[s.ses.state] || "") : ""; dot: !!s.ses && s.ses.state === "running"; pulse: true; anchors.verticalCenter: parent.verticalCenter } }
        }
        Txt { visible: !!s.ses; width: parent.width; text: s.ses ? s.ses.goal : ""; color: Theme.text2; lines: 3 }
        Row {
            visible: !!s.ses && (s.active || !!s.ses.url)
            spacing: 8
            Btn { visible: s.active; kind: "danger"; small: true; icon: "stop"; iconSize: 15; text: "Stop agent"; onClicked: s.stop() }
            DotLoader { visible: !!s.ses && s.ses.state === "running"; size: 6; anchors.verticalCenter: parent.verticalCenter }
            MonoLabel { visible: !!s.ses && !!s.ses.url; width: Math.min(implicitWidth, top.width - 160); text: s.ses && s.ses.url ? "Also at " + s.ses.url : ""; anchors.verticalCenter: parent.verticalCenter }
        }
        Empty { visible: !s.ses; bare: true; text: "Session not found." }
    }

    Card {
        visible: !!s.ses
        anchors.top: top.bottom
        anchors.topMargin: 14
        anchors.bottom: sendBox.visible ? sendBox.top : parent.bottom
        anchors.bottomMargin: 14
        x: s.pad
        width: s.width - 2 * s.pad
        ListView {
            id: log
            property bool stick: true
            anchors.fill: parent
            anchors.margins: 16
            spacing: 3
            clip: true
            model: lines
            boundsBehavior: Flickable.StopAtBounds
            onMovementEnded: stick = atYEnd
            ScrollIndicator.vertical: ScrollIndicator { }
            delegate: RowLayout {
                required property string at
                required property string kind
                required property string text
                width: log.width
                spacing: 10
                MonoLabel { Layout.alignment: Qt.AlignTop; Layout.topMargin: 1; Layout.preferredWidth: 62; visible: log.width >= 380; text: T.fmtTime(at) }
                MonoLabel { Layout.alignment: Qt.AlignTop; Layout.topMargin: 1; Layout.preferredWidth: 34; text: s.kindLabel[kind] || ""; color: kind === "error" ? Theme.urgent : kind === "user" ? Theme.accent : kind === "tool" ? Theme.strong : Theme.text3 }
                Txt {
                    Layout.fillWidth: true
                    text: parent.text
                    font.family: Theme.mono
                    font.pixelSize: Theme.tXs + 0.5
                    color: kind === "error" ? Theme.urgent : kind === "status" || kind === "tool_result" ? Theme.text2 : Theme.text
                }
            }
        }
        Row {
            visible: !lines.count
            anchors.centerIn: parent
            spacing: 12
            DotLoader { visible: s.loading; size: 6; anchors.verticalCenter: parent.verticalCenter }
            Txt { text: s.loading ? "Loading the log" : "No output yet."; color: Theme.text2; anchors.verticalCenter: parent.verticalCenter }
        }
    }

    RowLayout {
        id: sendBox
        visible: s.active
        x: s.pad
        width: s.width - 2 * s.pad
        anchors.bottom: parent.bottom
        anchors.bottomMargin: Theme.s4
        spacing: 8
        Input { id: msgIn; Layout.fillWidth: true; placeholderText: "Message this agent"; onAccepted: s.sendMsg() }
        Btn { kind: "primary"; icon: "send"; iconStroke: 2.2; enabled: msgIn.text.trim() !== ""; onClicked: s.sendMsg() }
    }
}
