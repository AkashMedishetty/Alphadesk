import QtQuick
import Orbit

// Talks to the tablet's Orbit Drop service (os/device/orbit-drop.mjs, 127.0.0.1:8791): one
// long-poll on /state while `active` (it answers the moment something changes, else every 25 s;
// backs off to 30 s while the service is not running), plus actions. Used by the Drop app and by
// the shell's incoming prompt.
QtObject {
    id: dc
    property bool active: true
    property string url: Native.env("ORBIT_DROP_URL") || "http://127.0.0.1:8791"
    property var state: null
    property bool online: false
    property bool ready: false
    readonly property var me: state ? state.me : null
    readonly property var settings: state ? state.settings : ({})
    readonly property var peers: state ? state.peers : []
    readonly property var known: state ? state.known : []
    readonly property var incoming: state && state.incoming.length ? state.incoming[0] : null
    readonly property var transfers: state ? state.transfers : []
    readonly property var received: state ? state.received : []

    property var _xhr: null
    property int _fails: 0
    property Timer _next: Timer { interval: 10; onTriggered: dc.poll() }
    property TextEdit _clip: TextEdit { visible: false }

    onActiveChanged: {
        if (active) poll();
        else if (_xhr) { var x = _xhr; _xhr = null; x.abort(); }
    }
    Component.onCompleted: if (active) poll()

    function poll() {
        if (!active || _xhr) return;
        var x = new XMLHttpRequest();
        _xhr = x;
        x.open("GET", url + "/state?since=" + (state ? state.version : 0) + "&wait=" + (state ? 25 : 0));
        x.setRequestHeader("x-orbit-device", "1");
        x.onreadystatechange = function () {
            if (x.readyState !== XMLHttpRequest.DONE || dc._xhr !== x) return;
            dc._xhr = null;
            var s = null;
            try { s = x.status === 200 ? JSON.parse(x.responseText) : null; } catch (e) {}
            dc.ready = true;
            if (s) {
                dc._fails = 0;
                dc.online = true;
                if (!dc.state || s.version !== dc.state.version) dc.state = s;
                dc._next.interval = 10;
            } else {
                dc._fails++;
                dc.online = false;
                dc._next.interval = Math.min(30000, 1000 * Math.pow(2, Math.min(dc._fails, 5)));
            }
            dc._next.restart();
        };
        x.send();
    }

    /** Promise of the parsed answer; rejects with {status, message}. */
    function call(method, p, body) {
        return new Promise(function (resolve, reject) {
            var x = new XMLHttpRequest();
            x.open(method, dc.url + p);
            x.setRequestHeader("x-orbit-device", "1");
            if (body !== undefined) x.setRequestHeader("content-type", "application/json");
            x.onreadystatechange = function () {
                if (x.readyState !== XMLHttpRequest.DONE) return;
                var data = null;
                try { data = x.responseText ? JSON.parse(x.responseText) : null; } catch (e) {}
                if (x.status >= 200 && x.status < 300) resolve(data);
                else reject({ status: x.status, message: data && data.error ? String(data.error) : (x.status ? "Drop answered " + x.status : "Drop is not running on this tablet") });
            };
            x.send(body === undefined ? null : JSON.stringify(body));
        });
    }
    /** call() with a toast on failure. */
    function act(method, p, body) {
        return call(method, p, body).then(null, function (e) { Store.toast("urgent", e.message); throw e; });
    }

    function accept(req, remember) { return act("POST", "/incoming/" + req.id + "/accept", { remember: !!remember }); }
    function decline(req) { return act("POST", "/incoming/" + req.id + "/decline", {}); }
    function copyText(s) { _clip.text = s; _clip.selectAll(); _clip.copy(); _clip.text = ""; }
}
