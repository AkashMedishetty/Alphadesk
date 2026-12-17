.pragma library
// Time formatting in the tablet's local zone (mirrors client/src/lib/time.ts).

function toDate(d) { return d instanceof Date ? d : new Date(d); }

function fmtTime(d) { return Qt.formatTime(toDate(d), "h:mm AP").toLowerCase(); }
function fmtDay(d) { return Qt.formatDate(toDate(d), "ddd d MMM"); }
function fmtLongDate(d) { return Qt.formatDate(toDate(d), "dddd d MMMM"); }
function fmtWeekday(d) { return Qt.formatDate(toDate(d), "ddd"); }
function fmtDayNum(d) { return Qt.formatDate(toDate(d), "d"); }
function fmtMonth(d) { return Qt.formatDate(toDate(d), "MMM"); }
function fmtClock(d) { return Qt.formatTime(toDate(d), "h:mm AP").replace(/\s*[AP]M$/i, ""); } // 12-hour, without am/pm (pair with fmtAmPm)
function fmtAmPm(d) { return Qt.formatTime(toDate(d), "AP").toLowerCase(); }

/** YYYY-MM-DD in local time. */
function dayKey(d) {
    var x = toDate(d);
    var p = function (n) { return n < 10 ? "0" + n : "" + n; };
    return x.getFullYear() + "-" + p(x.getMonth() + 1) + "-" + p(x.getDate());
}

function greeting(now) {
    var h = toDate(now).getHours();
    if (h < 5) return "Working late";
    if (h < 12) return "Good morning";
    if (h < 17) return "Good afternoon";
    return "Good evening";
}

/** "in 5 min", "2 h ago", "Tue 14 Dec". */
function relative(d, now) {
    var t = toDate(d).getTime();
    var diff = t - (now === undefined ? Date.now() : now);
    var m = Math.round(Math.abs(diff) / 60000);
    if (m < 1) return "now";
    if (m < 60) return diff > 0 ? "in " + m + " min" : m + " min ago";
    var h = Math.round(m / 60);
    if (h < 24) return diff > 0 ? "in " + h + " h" : h + " h ago";
    var days = Math.round(h / 24);
    if (days < 7) return diff > 0 ? "in " + days + " d" : days + " d ago";
    return fmtDay(t);
}

/** mm:ss under an hour, h:mm:ss above; negative → "-". */
function countdown(ms) {
    var neg = ms < 0;
    var s = Math.floor(Math.abs(ms) / 1000);
    var h = Math.floor(s / 3600); s -= h * 3600;
    var m = Math.floor(s / 60); s -= m * 60;
    var p = function (n) { return n < 10 ? "0" + n : "" + n; };
    var body = h > 0 ? h + ":" + p(m) + ":" + p(s) : m + ":" + p(s);
    return neg ? "-" + body : body;
}
