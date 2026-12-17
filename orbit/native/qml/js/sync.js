.pragma library
// Snapshot reducer (mirrors client/src/lib/sync.ts): collections are id → item records,
// replaced (never mutated) so bindings over an untouched collection do not re-evaluate.

var COLLECTIONS = ["events", "vendors", "runsheet", "reminders", "inbox", "approvals", "commands", "sessions", "devices", "notices"];

function toRecord(list) {
    var rec = {};
    for (var i = 0; list && i < list.length; i++) if (list[i] && list[i].id) rec[list[i].id] = list[i];
    return rec;
}

function upsert(rec, item) {
    if (!item || !item.id) return rec;
    var next = Object.assign({}, rec);
    next[item.id] = item;
    return next;
}

function patch(rec, id, p) {
    var cur = rec[id];
    if (!cur) return rec;
    var next = Object.assign({}, rec);
    next[id] = Object.assign({}, cur, p);
    return next;
}

function remove(rec, id) {
    if (!(id in rec)) return rec;
    var next = Object.assign({}, rec);
    delete next[id];
    return next;
}

function sameItem(a, b) {
    if (a === b) return true;
    if (!a || !b) return false;
    if (a.updatedAt !== undefined && b.updatedAt !== undefined && a.updatedAt !== b.updatedAt) return false;
    return JSON.stringify(a) === JSON.stringify(b);
}

/** Merges a fresh list into an existing record; returns the old record when nothing changed. */
function mergeList(old, list, keep) {
    var rec = {};
    var same = true;
    var n = 0;
    for (var i = 0; list && i < list.length; i++) {
        var item = list[i];
        if (!item || !item.id) continue;
        var before = old[item.id];
        if (sameItem(before, item)) rec[item.id] = before;
        else { rec[item.id] = item; same = false; }
        n++;
    }
    for (var id in old) {
        if (!(id in rec) && keep && keep(id)) { rec[id] = old[id]; n++; }
    }
    return same && n === Object.keys(old).length ? old : rec;
}

/** Keeps the newest `cap` items (createdAt / receivedAt). */
function prune(rec, cap) {
    var ids = Object.keys(rec);
    if (ids.length <= cap) return rec;
    var key = function (id) { return String(rec[id].createdAt || rec[id].receivedAt || ""); };
    ids.sort(function (a, b) { return key(b) < key(a) ? -1 : key(b) > key(a) ? 1 : 0; });
    var next = {};
    for (var i = 0; i < cap; i++) next[ids[i]] = rec[ids[i]];
    return next;
}

function values(rec) { var out = []; for (var k in rec) out.push(rec[k]); return out; }

function byKey(key, dir) {
    dir = dir || 1;
    return function (a, b) { var ka = a[key], kb = b[key]; return ka < kb ? -dir : ka > kb ? dir : 0; };
}

/** Trimmed snapshot for the on-disk cache (fast first paint). */
function trimForCache(recs, now) {
    var cutoff = now - 3 * 86400000;
    var newest = function (k) { return byKey(k, -1); };
    var s = {};
    s.events = values(recs.events).filter(function (e) { return e.status !== "done" || Date.parse(e.endsAt || e.startsAt) > now - 30 * 86400000; });
    s.vendors = values(recs.vendors);
    s.runsheet = values(recs.runsheet);
    s.reminders = values(recs.reminders).filter(function (r) { return !r.done || Date.parse(r.dueAt) > cutoff; });
    s.inbox = values(recs.inbox).sort(newest("receivedAt")).slice(0, 200);
    s.approvals = values(recs.approvals).filter(function (a) { return a.state === "pending" || Date.parse(a.decidedAt || a.createdAt) > cutoff; });
    s.commands = values(recs.commands).filter(function (c) { return c.id.indexOf("tmp-") !== 0; }).sort(newest("createdAt")).slice(0, 30);
    s.sessions = values(recs.sessions).sort(newest("updatedAt")).slice(0, 30).map(function (x) { return Object.assign({}, x, { recent: (x.recent || []).slice(-3) }); });
    s.devices = values(recs.devices);
    s.notices = values(recs.notices).sort(newest("createdAt")).slice(0, 50);
    return s;
}
