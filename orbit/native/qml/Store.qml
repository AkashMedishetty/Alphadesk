pragma Singleton
import QtQuick
import QtWebSockets
import Orbit
import "js/sync.js" as S
import "js/labels.js" as L

// The single store (mirrors client/src/lib/store.svelte.ts): synced collections, the hub
// WebSocket (ticket, backoff, 20 s ping), optimistic mutations with rollback, the offline
// command outbox, toasts, the router, and the tablet's device service.
QtObject {
    id: store

    // ─────────────── state ───────────────
    property string token: Native.load("token")
    property string hubUrl: Native.load("hub") || Native.hubUrl
    property var me: parse(Native.load("me"))
    property var hello: parse(Native.load("hello"))
    property string conn: "offline" // connecting | live | reconnecting | offline
    property double now: Date.now()
    property var toasts: []
    property var aliases: ({})
    property bool hydrated: false
    readonly property bool mockAI: !!(hello && hello.mockAI)
    readonly property bool demo: false

    // id → item records, one property per collection (bindings only see their own collection)
    property var events_: ({})
    property var vendors_: ({})
    property var runsheet_: ({})
    property var reminders_: ({})
    property var inbox_: ({})
    property var approvals_: ({})
    property var commands_: ({})
    property var sessions_: ({})
    property var devices_: ({})
    property var notices_: ({})

    readonly property var events: S.values(events_).sort(S.byKey("startsAt"))
    readonly property var vendors: S.values(vendors_).sort(function (a, b) { return a.name.localeCompare(b.name); })
    readonly property var runsheet: S.values(runsheet_).sort(S.byKey("at"))
    readonly property var reminders: S.values(reminders_).sort(S.byKey("dueAt"))
    readonly property var inbox: S.values(inbox_).sort(S.byKey("receivedAt", -1))
    readonly property var approvals: S.values(approvals_).sort(S.byKey("createdAt", -1))
    readonly property var commands: S.values(commands_).sort(S.byKey("createdAt", -1))
    readonly property var sessions: S.values(sessions_).sort(S.byKey("updatedAt", -1))
    readonly property var devices: S.values(devices_).sort(function (a, b) { return Number(b.online) - Number(a.online) || a.name.localeCompare(b.name); })
    readonly property var notices: S.values(notices_).sort(S.byKey("createdAt", -1))

    readonly property var pendingApprovals: approvals.filter(function (a) { return a.state === "pending"; })
    readonly property var liveSessions: sessions.filter(function (s) { return s.state === "running" || s.state === "starting" || s.state === "waiting"; })
    readonly property int unreadInbox: inbox.filter(function (m) { return m.direction === "in" && !m.read; }).length
    readonly property int waitingSessions: sessions.filter(function (s) { return s.state === "waiting"; }).length
    readonly property int dueReminders: reminders.filter(function (r) { return !r.done && Date.parse(r.dueAt) <= now; }).length

    // ─────────────── router ───────────────
    property var stack: ["/"]
    readonly property string full: stack[stack.length - 1]
    readonly property string path: full.split("?")[0]
    readonly property var parts: path.split("/").filter(Boolean).map(decodeURIComponent)
    readonly property string section: parts.length ? parts[0] : ""
    readonly property var query: parseQuery(full.split("?")[1] || "")
    /** The last non-overlay route: what stays visible under the command sheet. */
    property string basePath: "/"
    onPathChanged: if (section !== "commands") basePath = path

    function go(p, replace) {
        if (p.charAt(0) !== "/") p = "/" + p;
        if (p === full && !replace) return;
        var s = stack.slice();
        if (replace) s[s.length - 1] = p;
        else { s.push(p); if (s.length > 60) s.shift(); }
        stack = s;
    }
    function back(fallback) {
        if (stack.length > 1) stack = stack.slice(0, -1);
        else go(fallback || "/", true);
    }
    function parseQuery(q) {
        var out = {};
        q.split("&").forEach(function (kv) { if (!kv) return; var i = kv.indexOf("="); out[decodeURIComponent(i < 0 ? kv : kv.slice(0, i))] = i < 0 ? "" : decodeURIComponent(kv.slice(i + 1)); });
        return out;
    }

    // ─────────────── internals ───────────────
    property var _ws: WebSocket {
        id: ws
        active: false
        onTextMessageReceived: function (message) {
            store._lastMsg = Date.now();
            var msg;
            try { msg = JSON.parse(message); } catch (e) { return; }
            store.handle(msg);
        }
        onStatusChanged: function (st) {
            if (st === WebSocket.Open) {
                store._retry = 0;
                store._lastMsg = Date.now();
                store.conn = "live";
                for (var id in store._subs) store.send({ t: "subscribe.session", sessionId: id });
                store._replayOutbox();
            } else if (st === WebSocket.Closed || st === WebSocket.Error) {
                if (!store._wsWanted) return;
                store._wsWanted = false;
                ws.active = false;
                store._scheduleReconnect();
            }
        }
    }
    property bool _wsWanted: false
    property bool _connecting: false
    property int _retry: 0
    property double _lastMsg: 0
    property var _outbox: parse(Native.load("outbox")) || []
    property bool _replaying: false
    property var _subs: ({})
    property var _deltas: ({})
    property int _toastSeq: 0
    property int _liveInserts: 0
    property var _pending: []

    property var _clock: Timer {
        interval: 60000 - (Date.now() % 60000) + 20
        running: true
        repeat: true
        onTriggered: { store.now = Date.now(); interval = 60000 - (Date.now() % 60000) + 20; }
    }
    property var _pinger: Timer {
        interval: 20000
        repeat: true
        running: store.conn === "live"
        onTriggered: {
            // Half-open sockets never error: notice the silence instead.
            if (Date.now() - store._lastMsg > 45000) store._dropSocket(true);
            else store.send({ t: "ping", at: Date.now() });
        }
    }
    property var _retryTimer: Timer { onTriggered: store.connect() }
    property var _persistTimer: Timer { interval: 1200; onTriggered: store._persist() }
    property var _deltaTimer: Timer { interval: 50; onTriggered: store._flushDeltas() }
    property var _toastTimer: Timer {
        interval: 500
        repeat: true
        running: store.toasts.length > 0
        onTriggered: {
            var t = Date.now();
            var keep = store.toasts.filter(function (x) { return !x.until || x.until > t; });
            if (keep.length !== store.toasts.length) store.toasts = keep;
        }
    }
    property var _sweeper: Timer {
        interval: 1000
        repeat: true
        running: store._pending.length > 0
        onTriggered: {
            var t = Date.now();
            store._pending = store._pending.filter(function (p) {
                if (t - p.at < p.timeout) return true;
                try { p.xhr.abort(); } catch (e) {}
                return false;
            });
        }
    }

    Component.onCompleted: {
        var cached = parse(Native.load("snapshot"));
        if (cached && token) {
            for (var i = 0; i < S.COLLECTIONS.length; i++) _setRec(S.COLLECTIONS[i], S.toRecord(cached[S.COLLECTIONS[i]]));
            hydrated = true;
        }
        Theme.pref = Native.load("theme") || "system";
        for (var j = 0; j < _outbox.length; j++) if (!commands_[_outbox[j].tmpId]) _putQueued(_outbox[j]);
        if (token) connect();
    }

    function parse(s) { if (!s) return null; try { return JSON.parse(s); } catch (e) { return null; } }
    function _rec(c) { return store[c + "_"]; }
    function _setRec(c, rec) { if (S.COLLECTIONS.indexOf(c) >= 0 && store[c + "_"] !== rec) store[c + "_"] = rec; }

    // ─────────────── auth ───────────────
    function setAuth(tok, who) {
        token = tok;
        me = who;
        Native.save("token", tok);
        Native.save("me", JSON.stringify(who));
        connect();
    }
    function setHubUrl(url) {
        url = (url || "").trim().replace(/\/+$/, "");
        hubUrl = url || Native.hubUrl;
        Native.save("hub", url);
        if (token) { disconnect(); connect(); }
    }
    function signOut() {
        disconnect();
        token = "";
        me = null;
        hello = null;
        for (var i = 0; i < S.COLLECTIONS.length; i++) _setRec(S.COLLECTIONS[i], {});
        hydrated = false;
        _outbox = [];
        ["token", "snapshot", "me", "hello", "outbox"].forEach(function (k) { Native.save(k, ""); });
        stack = ["/"];
    }
    function setTheme(t) {
        Theme.pref = t;
        Native.save("theme", t === "system" ? "" : t);
    }

    // ─────────────── REST ───────────────
    /** Promise of the parsed JSON body; rejects with {status, message}. */
    function api(method, p, body, opts) {
        return request(hubUrl + "/api" + p, method, body, (opts && opts.auth === false) ? {} : (token ? { authorization: "Bearer " + token } : {}), 20000)
            .then(null, function (e) {
                if (e.status === 401 && !(opts && opts.auth === false) && store.token) {
                    store.toast("urgent", "This device was signed out by the hub.");
                    store.signOut();
                }
                if (e.status === 0) e.message = "Cannot reach your hub";
                throw e;
            });
    }
    function request(url, method, body, headers, timeout) {
        return new Promise(function (resolve, reject) {
            var x = new XMLHttpRequest();
            x.open(method, url);
            for (var h in headers) x.setRequestHeader(h, headers[h]);
            if (body !== undefined) x.setRequestHeader("content-type", "application/json");
            var entry = { xhr: x, at: Date.now(), timeout: timeout || 20000 };
            x.onreadystatechange = function () {
                if (x.readyState !== XMLHttpRequest.DONE) return;
                store._pending = store._pending.filter(function (p) { return p !== entry; });
                var data = null;
                if (x.responseText) { try { data = JSON.parse(x.responseText); } catch (e) { data = x.responseText; } }
                if (x.status >= 200 && x.status < 300) resolve(data);
                else reject({ status: x.status, message: (data && data.error) ? String(data.error) : (x.status ? "Request failed (" + x.status + ")" : "Network error") });
            };
            store._pending = store._pending.concat([entry]);
            x.send(body === undefined ? null : JSON.stringify(body));
        });
    }

    // ─────────────── WebSocket ───────────────
    function wsUrl(ticket) { return hubUrl.replace(/^http/, "ws") + "/ws?ticket=" + encodeURIComponent(ticket); }

    function connect() {
        if (!token || _wsWanted || _connecting) return;
        _retryTimer.stop();
        conn = _retry === 0 ? "connecting" : "reconnecting";
        _connecting = true;
        api("POST", "/ws/ticket").then(function (r) {
            _connecting = false;
            if (!store.token || store._wsWanted) return;
            store._wsWanted = true;
            ws.url = store.wsUrl(r.ticket);
            ws.active = true;
        }, function () {
            _connecting = false;
            if (store.token) store._scheduleReconnect();
        });
    }
    function disconnect() {
        _retryTimer.stop();
        _wsWanted = false;
        ws.active = false;
        _retry = 0;
        conn = "offline";
    }
    function _scheduleReconnect() {
        if (!token) return;
        _retry++;
        conn = "reconnecting";
        var base = Math.min(30000, 1000 * Math.pow(2, Math.min(_retry - 1, 5)));
        _retryTimer.interval = Math.round(base * (0.75 + Math.random() * 0.5));
        _retryTimer.restart();
        if (_retry === 3) api("GET", "/me").then(null, function () {});
    }
    function _dropSocket(reconnect) {
        _wsWanted = false;
        ws.active = false;
        if (reconnect) _scheduleReconnect();
    }
    function send(msg) { if (ws.status === WebSocket.Open) ws.sendTextMessage(JSON.stringify(msg)); }

    function handle(msg) {
        switch (msg.t) {
        case "hello":
            hello = { userId: msg.userId, deviceId: msg.deviceId, version: msg.version, mockAI: msg.mockAI, serverTime: msg.serverTime };
            Native.save("hello", JSON.stringify(hello));
            return;
        case "session.log": {
            var subs = _subs[msg.line.sessionId];
            if (subs) subs.forEach(function (fn) { fn(msg.line); });
            return;
        }
        case "error":
            toast("warn", msg.message);
            return;
        case "pong": case "helper.request":
            return;
        case "command.delta":
            _deltas[msg.id] = (_deltas[msg.id] || "") + msg.text;
            if (!_deltaTimer.running) _deltaTimer.start();
            return;
        case "snapshot": {
            _flushDeltas();
            for (var i = 0; i < S.COLLECTIONS.length; i++) {
                var c = S.COLLECTIONS[i];
                _setRec(c, S.mergeList(_rec(c), msg.data[c], c === "commands" ? function (id) { return id.indexOf("tmp-") === 0 && !store.aliases[id]; } : null));
            }
            _liveInserts = 0;
            hydrated = true;
            _schedulePersist();
            return;
        }
        case "upsert": {
            if (S.COLLECTIONS.indexOf(msg.c) < 0) return;
            if (msg.c === "commands") _flushDeltas();
            if (msg.c === "notices" && !notices_[msg.item.id]) {
                var n = msg.item;
                if (!n.read && Date.now() - Date.parse(n.createdAt) < 120000)
                    toast(n.level, n.title, n.href ? { label: "Open", run: function () { store.go(n.href); } } : undefined);
            }
            var rec = S.upsert(_rec(msg.c), msg.item);
            var caps = { commands: 100, inbox: 500, notices: 200 };
            if (caps[msg.c] && ++_liveInserts >= 50) { _liveInserts = 0; rec = S.prune(rec, caps[msg.c]); }
            _setRec(msg.c, rec);
            _schedulePersist();
            return;
        }
        case "remove":
            if (S.COLLECTIONS.indexOf(msg.c) < 0) return;
            _setRec(msg.c, S.remove(_rec(msg.c), msg.id));
            _schedulePersist();
            return;
        }
    }

    function _flushDeltas() {
        _deltaTimer.stop();
        var rec = commands_;
        for (var id in _deltas) {
            var cmd = rec[id];
            if (cmd) rec = S.patch(rec, id, { answer: (cmd.answer || "") + _deltas[id] });
        }
        _deltas = {};
        if (rec !== commands_) { commands_ = rec; _schedulePersist(); }
    }

    /** Live session log; returns an unsubscribe function. */
    function subscribeSession(id, fn) {
        var subs = Object.assign({}, _subs);
        if (!subs[id]) { subs[id] = []; send({ t: "subscribe.session", sessionId: id }); }
        subs[id] = subs[id].concat([fn]);
        _subs = subs;
        return function () {
            var s2 = Object.assign({}, store._subs);
            if (!s2[id]) return;
            s2[id] = s2[id].filter(function (f) { return f !== fn; });
            if (!s2[id].length) { delete s2[id]; store.send({ t: "unsubscribe.session", sessionId: id }); }
            store._subs = s2;
        };
    }

    function _schedulePersist() { _persistTimer.restart(); }
    function _persist() {
        if (!token) return;
        var recs = {};
        for (var i = 0; i < S.COLLECTIONS.length; i++) recs[S.COLLECTIONS[i]] = _rec(S.COLLECTIONS[i]);
        Native.save("snapshot", JSON.stringify(S.trimForCache(recs, Date.now())));
    }

    // ─────────────── local mutations ───────────────
    function get(c, id) { return _rec(c)[id]; }
    function put(c, item) { _setRec(c, S.upsert(_rec(c), item)); _schedulePersist(); }
    function drop(c, id) { _setRec(c, S.remove(_rec(c), id)); _schedulePersist(); }

    /** Patch locally now, run the request, reconcile or roll back with a toast. */
    function optimistic(c, id, p, req, errorText) {
        var before = _rec(c)[id];
        if (before) _setRec(c, S.patch(_rec(c), id, p));
        return req().then(function (res) {
            if (res && typeof res === "object" && res.id === id) store.put(c, res);
            return res;
        }, function (e) {
            if (before) store._setRec(c, S.upsert(store._rec(c), before));
            store.toast("urgent", (errorText || "Could not save change") + ": " + e.message);
            return undefined;
        });
    }

    /** Optimistic command: a card appears now; offline it waits in the outbox. Returns the temp id. */
    function command(text) {
        var tmpId = "tmp-" + Math.random().toString(36).slice(2, 10);
        var at = new Date().toISOString();
        put("commands", _tmpCommand(tmpId, text, at));
        _post({ tmpId: tmpId, text: text, at: at });
        return tmpId;
    }
    function ask(text) { go("/commands/" + command(text)); }
    function retryCommand(cmd) {
        if (cmd.id.indexOf("tmp-") === 0) {
            drop("commands", cmd.id);
            _setOutbox(_outbox.filter(function (q) { return q.tmpId !== cmd.id; }));
        }
        return command(cmd.text);
    }
    function resolveCommand(id) { return commands_[id] || commands_[aliases[id] || ""]; }

    function _tmpCommand(tmpId, text, createdAt) {
        return { id: tmpId, userId: me ? me.user.id : "", text: text, state: "queued", steps: [], answer: "", approvalIds: [], createdAt: createdAt };
    }
    function _putQueued(q) {
        var cur = commands_[q.tmpId] || _tmpCommand(q.tmpId, q.text, q.at);
        put("commands", Object.assign({}, cur, { state: "queued", steps: [{ at: new Date().toISOString(), kind: "text", label: "Offline — will send when the hub is reachable" }] }));
    }
    function _setOutbox(list) {
        _outbox = list;
        Native.save("outbox", list.length ? JSON.stringify(list) : "");
    }
    function _post(q) {
        return api("POST", "/command", { text: q.text }).then(function (cmd) {
            store._setOutbox(store._outbox.filter(function (x) { return x.tmpId !== q.tmpId; }));
            var a = Object.assign({}, store.aliases); a[q.tmpId] = cmd.id; store.aliases = a;
            if (!store.commands_[cmd.id]) store.put("commands", cmd);
            store.drop("commands", q.tmpId);
        }, function (e) {
            if (e.status === 0) {
                if (!store._outbox.some(function (x) { return x.tmpId === q.tmpId; })) store._setOutbox(store._outbox.concat([q]));
                store._putQueued(q);
                return;
            }
            store._setOutbox(store._outbox.filter(function (x) { return x.tmpId !== q.tmpId; }));
            var cur = store.commands_[q.tmpId] || store._tmpCommand(q.tmpId, q.text, q.at);
            store.put("commands", Object.assign({}, cur, { state: "error", steps: [], answer: "Couldn't send: " + e.message, finishedAt: new Date().toISOString() }));
        });
    }
    function _replayOutbox() {
        if (_replaying || !_outbox.length || !token) return;
        _replaying = true;
        var list = _outbox.slice();
        var step = function (i) {
            if (i >= list.length) { store._replaying = false; return; }
            store._post(list[i]).then(function () {
                if (store._outbox.some(function (x) { return x.tmpId === list[i].tmpId; })) store._replaying = false;
                else step(i + 1);
            });
        };
        step(0);
    }

    // ─────────────── shared actions (client/src/lib/actions.ts) ───────────────
    function decide(a, decision, editedText) {
        var edited = editedText !== undefined && editedText !== a.editableText ? editedText : undefined;
        var p = { state: decision === "approve" ? "approved" : "rejected", decidedAt: new Date().toISOString() };
        if (edited !== undefined) p.editableText = edited;
        var body = { decision: decision };
        if (edited !== undefined) body.editedText = edited;
        return optimistic("approvals", a.id, p, function () { return store.api("POST", "/approvals/" + a.id + "/decide", body); },
                          decision === "approve" ? "Could not approve" : "Could not reject").then(function (res) {
            if (res) store.toast(decision === "approve" ? "success" : "info", (decision === "approve" ? "Approved · " : "Rejected · ") + a.title);
            return res;
        });
    }
    function toggleReminder(r) {
        var done = !r.done;
        return optimistic("reminders", r.id, { done: done }, function () { return store.api("PATCH", "/reminders/" + r.id, { done: done }); }, "Could not update reminder");
    }
    function patchRun(item, p) {
        return optimistic("runsheet", item.id, p, function () { return store.api("PATCH", "/runsheet/" + item.id, p); }, "Could not update run-sheet");
    }
    function deviceAction(d, action, args) {
        return api("POST", "/devices/" + d.id + "/action", { action: action, args: args || {} }).then(function (res) {
            if (res && res.kind) {
                store.put("approvals", res);
                store.toast("info", "Sent for approval", { label: "Review", run: function () { store.go("/approvals/" + res.id); } });
            } else store.toast("success", "Sent to " + d.name);
            return res;
        }, function (e) { store.toast("urgent", e.message); });
    }
    function markRead(ids) {
        ids.forEach(function (id) {
            var m = inbox_[id];
            if (m && !m.read) optimistic("inbox", id, { read: true }, function () { return store.api("PATCH", "/inbox/" + id, { read: true }); }, "Could not mark read");
        });
    }

    // ─────────────── toasts ───────────────
    function toast(level, text, action, ttlMs) {
        var ttl = ttlMs === undefined ? (action ? 6000 : 3800) : ttlMs;
        var t = { id: ++_toastSeq, level: level, text: text, action: action || null, until: ttl > 0 ? Date.now() + ttl : 0 };
        toasts = toasts.slice(-2).concat([t]);
    }
    function dismissToast(id) { toasts = toasts.filter(function (t) { return t.id !== id; }); }

    // ─────────────── the tablet's device service (os/device/orbit-device.mjs) ───────────────
    function device(method, p, body) {
        return request(Native.deviceUrl + p, method, body, { "x-orbit-device": "1" }, 30000).then(null, function (e) {
            if (e.status === 0) e.message = "The tablet's device service is not answering";
            throw e;
        });
    }
    function showApp(app) { return device("POST", "/apps/show", { app: app }).then(null, function (e) { store.toast("urgent", e.message); }); }
}
