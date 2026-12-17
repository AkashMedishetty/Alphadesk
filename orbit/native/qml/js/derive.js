.pragma library
.import "time.js" as T
// Pure view-model helpers (mirrors client/src/lib/derive.ts).

function ms(iso) { return Date.parse(iso); }

/** Effective time of a run-sheet item including any day-of delay. */
function runAt(r) { return ms(r.at) + (r.delayedMin || 0) * 60000; }

function todayTimeline(events, runsheet, reminders, now) {
    var today = T.dayKey(now);
    var out = [];
    var titleById = {};
    var i, e, r;
    for (i = 0; i < events.length; i++) titleById[events[i].id] = events[i].title;
    for (i = 0; i < events.length; i++) {
        e = events[i];
        if (e.status === "cancelled" || T.dayKey(e.startsAt) !== today) continue;
        out.push({ key: "e" + e.id, kind: "event", id: e.id, at: e.startsAt, title: e.title,
                   sub: [e.client, e.venue].filter(Boolean).join(" · "),
                   done: e.status === "done" || e.status === "wrap", live: e.status === "live", href: "/events/" + e.id });
    }
    for (i = 0; i < runsheet.length; i++) {
        r = runsheet[i];
        var at = new Date(runAt(r)).toISOString();
        if (T.dayKey(at) !== today) continue;
        out.push({ key: "r" + r.id, kind: "run", id: r.id, at: at, title: r.title,
                   sub: [titleById[r.eventId], r.owner].filter(Boolean).join(" · "),
                   done: r.done, delayedMin: r.delayedMin || 0, href: "/events/" + r.eventId });
    }
    for (i = 0; i < reminders.length; i++) {
        r = reminders[i];
        if (T.dayKey(r.dueAt) !== today) continue;
        out.push({ key: "m" + r.id, kind: "reminder", id: r.id, at: r.dueAt, title: r.text,
                   sub: r.repeat ? "Repeats " + r.repeat : "", done: r.done, href: "/reminders" });
    }
    return out.sort(function (a, b) { return ms(a.at) - ms(b.at) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0); });
}

function upcomingEvents(events, now, days) {
    var start = now.getTime();
    var end = start + (days || 7) * 86400000;
    var today = T.dayKey(now);
    return events.filter(function (e) {
        if (e.status === "cancelled" || e.status === "done") return false;
        var t = ms(e.startsAt);
        return t <= end && (t >= start || T.dayKey(e.startsAt) === today || e.status === "live");
    }).sort(function (a, b) { return ms(a.startsAt) - ms(b.startsAt); });
}

function eventBucket(e) {
    switch (e.status) {
    case "live": case "wrap": return "live";
    case "lead": return "leads";
    case "done": case "cancelled": return "done";
    default: return "upcoming";
    }
}

var TRIAGE_RANK = { urgent: 0, "needs-reply": 1, fyi: 2 };

/** Groups messages by threadKey, newest thread first. */
function groupThreads(msgs) {
    var map = {};
    var order = [];
    var sorted = msgs.slice().sort(function (a, b) { return ms(a.receivedAt) - ms(b.receivedAt); });
    for (var i = 0; i < sorted.length; i++) {
        var m = sorted[i];
        var t = map[m.threadKey];
        if (!t) {
            t = { key: m.threadKey, channel: m.channel, title: "", last: m, unread: 0, count: 0, triage: "", draftApprovalId: "" };
            map[m.threadKey] = t;
            order.push(t);
        }
        t.last = m;
        t.count++;
        if (m.direction === "in") {
            t.title = m.from;
            if (!m.read) t.unread++;
        } else if (!t.title) t.title = m.to || m.from;
        if (m.draftApprovalId) t.draftApprovalId = m.draftApprovalId;
        if (m.triage && m.direction === "in" && (!m.read || !t.triage)) {
            if (!t.triage || TRIAGE_RANK[m.triage] < TRIAGE_RANK[t.triage]) t.triage = m.triage;
        }
    }
    return order.sort(function (a, b) { return ms(b.last.receivedAt) - ms(a.last.receivedAt); });
}

function needsYou(approvals, inbox, reminders, now) {
    var horizon = now.getTime() + 3600000;
    return {
        approvals: approvals.filter(function (a) { return a.state === "pending"; }).length,
        urgent: inbox.filter(function (m) { return m.direction === "in" && !m.read && m.triage === "urgent"; }).length,
        due: reminders.filter(function (r) { return !r.done && ms(r.dueAt) <= horizon; }).length
    };
}

function reminderGroup(r, now) {
    if (r.done) return "done";
    var same = T.dayKey(r.dueAt) === T.dayKey(now);
    if (ms(r.dueAt) < now.getTime()) return same ? "today" : "overdue";
    return same ? "today" : "upcoming";
}

/** Day-of: earliest undone started item is "current", the one after it "next". */
function dayOfFocus(items, now) {
    var open = items.filter(function (i) { return !i.done; }).sort(function (a, b) { return runAt(a) - runAt(b); });
    if (!open.length) return { current: null, next: null, remaining: [] };
    if (runAt(open[0]) <= now) return { current: open[0], next: open[1] || null, remaining: open.slice(2) };
    return { current: null, next: open[0], remaining: open.slice(1) };
}

/** ₹12,50,000 (Indian grouping for INR), otherwise "USD 1,250". */
function money(n, currency) {
    if (n === undefined || n === null) return "—";
    currency = currency || "INR";
    var s = String(Math.round(Math.abs(n)));
    var out;
    if (currency === "INR") {
        var last3 = s.slice(-3);
        var rest = s.slice(0, -3);
        out = (rest ? rest.replace(/\B(?=(\d{2})+(?!\d))/g, ",") + "," : "") + last3;
        return (n < 0 ? "-" : "") + "₹" + out;
    }
    out = s.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    var sym = { USD: "$", EUR: "€", GBP: "£" }[currency];
    return (n < 0 ? "-" : "") + (sym ? sym + out : currency + " " + out);
}
