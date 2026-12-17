.pragma library
.import "time.js" as T
// Pure helpers for the Mail app: names and addresses, mailbox threads, quoting, reply recipients.

var TRIAGE_RANK = { urgent: 0, "needs-reply": 1, fyi: 2 };

function trim(s) { return String(s || "").trim(); }

/** Splits "A <a@x>, "Doe, J" <j@y>" on commas outside quotes. */
function splitAddrs(s) {
    if (!s) return [];
    return String(s).split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/).map(trim).filter(Boolean);
}

/** "Rose Florist <rose@x>" → "Rose Florist"; a bare address stays as it is. */
function personName(s) {
    s = trim(s);
    var m = /^"?([^"<]*?)"?\s*<([^>]+)>$/.exec(s);
    if (m) return trim(m[1]) || trim(m[2]);
    return s;
}

function addrOf(s) {
    var m = /<([^>]+)>/.exec(s || "");
    return trim(m ? m[1] : s).toLowerCase();
}

function people(list, own) {
    return splitAddrs(list).filter(function (a) { return addrOf(a) !== own; }).map(personName);
}

function initials(name) {
    var words = trim(name).replace(/@.*/, "").split(/[\s._-]+/).filter(function (w) { return /^[A-Za-z0-9\u00C0-\uFFFF]/.test(w); });
    return words.slice(0, 2).map(function (w) { return w.charAt(0).toUpperCase(); }).join("") || "?";
}

function size(n) {
    if (!(n >= 0)) return "";
    if (n < 1024) return n + " B";
    if (n < 1024 * 1024) return Math.round(n / 1024) + " KB";
    return (n / 1048576).toFixed(n < 10 * 1048576 ? 1 : 0) + " MB";
}

/** Email inbox messages → threads for a mailbox ("inbox": has mail from others, "sent": has mail from us). */
function threads(msgs, box, own) {
    var map = {}, order = [];
    var sorted = msgs.slice().sort(function (a, b) { return Date.parse(a.receivedAt) - Date.parse(b.receivedAt); });
    for (var i = 0; i < sorted.length; i++) {
        var m = sorted[i];
        var t = map[m.threadKey];
        if (!t) {
            t = { key: m.threadKey, msgs: [], last: m, lastIn: null, lastOut: null, unread: 0, triage: "", draftApprovalId: "", attachments: 0, eventId: "" };
            map[m.threadKey] = t;
            order.push(t);
        }
        t.msgs.push(m);
        t.last = m;
        if (m.direction === "in") { t.lastIn = m; if (!m.read) t.unread++; }
        else t.lastOut = m;
        if (m.draftApprovalId) t.draftApprovalId = m.draftApprovalId;
        if (m.attachments) t.attachments += m.attachments;
        if (m.eventId) t.eventId = m.eventId;
        if (m.triage && m.direction === "in" && (!m.read || !t.triage)) {
            if (!t.triage || TRIAGE_RANK[m.triage] < TRIAGE_RANK[t.triage]) t.triage = m.triage;
        }
    }
    var out = [];
    for (var j = 0; j < order.length; j++) {
        var th = order[j];
        var pick = box === "sent" ? th.lastOut : th.lastIn;
        if (!pick) continue;
        var name;
        if (box === "sent") {
            var to = people(pick.to, own);
            name = to.length ? "To " + to[0] + (to.length > 1 ? " +" + (to.length - 1) : "") : "To (no recipient)";
        } else {
            var from = {};
            th.msgs.forEach(function (x) { if (x.direction === "in") from[personName(x.from)] = true; });
            var names = Object.keys(from);
            name = names.length > 1 ? names.slice(-2).join(", ") : personName(pick.from);
        }
        out.push({
            kind: "thread", key: th.key, name: name,
            subject: th.last.subject || pick.subject || "(no subject)",
            snippet: (th.last.direction === "out" && box !== "sent" ? "You: " : "") + oneLine(th.last.body),
            at: th.last.receivedAt, unread: th.unread, count: th.msgs.length, triage: th.triage,
            draftApprovalId: th.draftApprovalId, attachments: th.attachments, eventId: th.eventId,
            search: (th.msgs.map(function (x) { return [x.from, x.to, x.cc, x.subject, x.body].join(" "); }).join(" ")).toLowerCase()
        });
    }
    return out.sort(function (a, b) { return Date.parse(b.at) - Date.parse(a.at); });
}

function oneLine(s) { return String(s || "").replace(/\s+/g, " ").trim().slice(0, 200); }

function matches(row, q) {
    q = trim(q).toLowerCase();
    if (!q) return true;
    var hay = row.search || [row.name, row.subject, row.snippet].join(" ").toLowerCase();
    return q.split(/\s+/).every(function (w) { return hay.indexOf(w) >= 0; });
}

function reSubject(s, kind) {
    var base = trim(s) || "(no subject)";
    if (kind === "forward") return /^fwd?\s*:/i.test(base) ? base : "Fwd: " + base;
    return /^re\s*:/i.test(base) ? base : "Re: " + base;
}

/** Recipients for a reply to `m` (an inbox message, or a full message with address arrays). */
function replyTo(m, all, own) {
    var from = m.from && typeof m.from === "object" ? fmt(m.from) : m.from;
    var to = Array.isArray(m.to) ? m.to.map(fmt).join(", ") : m.to;
    var cc = Array.isArray(m.cc) ? m.cc.map(fmt).join(", ") : m.cc;
    var rt = Array.isArray(m.replyTo) && m.replyTo.length ? m.replyTo.map(fmt).join(", ") : "";
    var mine = addrOf(from) === own || m.direction === "out";
    var primary = mine ? splitAddrs(to) : splitAddrs(rt || from);
    if (!all) return { to: primary.join(", "), cc: "" };
    var seen = {};
    primary.forEach(function (a) { seen[addrOf(a)] = true; });
    seen[own] = true;
    var rest = splitAddrs(to).concat(splitAddrs(cc)).filter(function (a) { var k = addrOf(a); if (seen[k]) return false; seen[k] = true; return true; });
    return { to: primary.join(", "), cc: rest.join(", ") };
}

function fmt(a) {
    if (!a) return "";
    if (typeof a === "string") return a;
    return a.name ? (/[,;<>@()]/.test(a.name) ? "\"" + a.name + "\" <" + a.address + ">" : a.name + " <" + a.address + ">") : a.address;
}

/** Quoted original for a reply, or the forwarded-message block. */
function quote(m, kind) {
    var text = String(m.text !== undefined ? m.text : (m.body || "")).replace(/\r\n/g, "\n").trim();
    var from = m.from && typeof m.from === "object" ? fmt(m.from) : (m.from || "");
    var when = m.date || m.receivedAt;
    if (kind === "forward") {
        var to = Array.isArray(m.to) ? m.to.map(fmt).join(", ") : (m.to || "");
        return "\n\n---------- Forwarded message ----------\nFrom: " + from + "\nDate: " + T.fmtDay(when) + ", " + T.fmtTime(when) +
               "\nSubject: " + (m.subject || "") + (to ? "\nTo: " + to : "") + "\n\n" + text;
    }
    return "\n\nOn " + T.fmtDay(when) + " at " + T.fmtTime(when) + ", " + personName(from) + " wrote:\n" +
           text.split("\n").map(function (l) { return "> " + l; }).join("\n");
}

function safeFilename(name) {
    var n = String(name || "attachment").replace(/[^A-Za-z0-9._ ()+-]+/g, "_").replace(/^[._ ]+/, "").slice(0, 100);
    return n || "attachment";
}
