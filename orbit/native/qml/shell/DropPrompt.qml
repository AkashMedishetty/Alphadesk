import QtQuick
import Orbit
import "../js/drop.js" as F

// System-wide Drop prompt: a nearby device asking to send shows here even when the Drop app is
// not on screen (also over the lock screen, like AirDrop: accepting only saves to Downloads).
// Light: one long-poll to 127.0.0.1:8791 that answers when something changes; nothing at all
// while receiving is turned off in Drop settings ("drop" = "off"), and the app does its own
// polling while it is visible.
Item {
    id: dp
    property bool enabledByUser: Native.load("drop") !== "off"
    readonly property bool dropVisible: Sys.app === "drop" || Sys.splitApp === "drop"
    property string dismissed: ""
    property var seen: ({})
    visible: !!dc.incoming && !dropVisible && dismissed !== dc.incoming.id && !Sys.screenOff

    DropClient { id: dc; active: dp.enabled && dp.enabledByUser && !dp.dropVisible && Native.env("ORBIT_DROP_PROMPT") !== "0" }
    Connections {
        target: Sys
        // re-read the switch when leaving Drop (its settings write it)
        function onAppChanged() { dp.enabledByUser = Native.load("drop") !== "off"; }
    }
    Connections {
        target: dc
        // a new request wakes the screen
        function onIncomingChanged() { if (dc.incoming && !dp.dropVisible && Sys.screenOff) Sys.setScreen(true); }
        // a finished incoming transfer: a quiet toast with a way to the files
        function onTransfersChanged() {
            var s = Object.assign({}, dp.seen), changed = false;
            dc.transfers.forEach(function (x) {
                if (x.direction !== "in" || F.active(x) || s[x.id]) return;
                s[x.id] = true;
                changed = true;
                if (x.state === "done" && Date.now() - (x.finishedAt || 0) < 60000)
                    Store.toast("success", "Received " + (x.count === 1 ? x.name : x.count + " files") + " from " + x.peer, { label: "Show", run: function () { Sys.open("drop"); } });
            });
            if (changed) dp.seen = s;
        }
    }

    IncomingSheet {
        req: dc.incoming
        client: dc
        onClosed: if (dc.incoming) dp.dismissed = dc.incoming.id
    }
}
