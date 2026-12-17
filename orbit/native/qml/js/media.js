.pragma library
// Helpers for Photos, Music and Videos: time and size labels, shell quoting, cache keys,
// library sources (home folders + USB drives under /media) and date grouping.

/** 187000 → "3:07"; 3725000 → "1:02:05". */
function dur(ms) {
    if (!(ms > 0)) return "0:00";
    var s = Math.floor(ms / 1000), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, ss = s % 60;
    return (h ? h + ":" + (m < 10 ? "0" : "") : "") + m + ":" + (ss < 10 ? "0" : "") + ss;
}

function size(bytes) {
    if (bytes >= 1e9) return (bytes / 1e9).toFixed(1) + " GB";
    if (bytes >= 1e6) return (bytes / 1e6).toFixed(1) + " MB";
    if (bytes >= 1e3) return Math.round(bytes / 1e3) + " KB";
    return bytes + " B";
}

/** Single-quote a string for /bin/sh. */
function shq(s) { return "'" + String(s).replace(/'/g, "'\\''") + "'"; }

/** A short stable key for cache file names. */
function hash(s) {
    var h = 5381, h2 = 52711;
    for (var i = 0; i < s.length; i++) { var c = s.charCodeAt(i); h = ((h << 5) + h + c) | 0; h2 = ((h2 << 5) + h2 ^ c) | 0; }
    return (h >>> 0).toString(16) + (h2 >>> 0).toString(16);
}

function base(path) { var n = String(path).split("/").pop(); var d = n.lastIndexOf("."); return d > 0 ? n.slice(0, d) : n; }
function folder(path) { var p = String(path).split("/"); p.pop(); return p.join("/"); }
function folderName(path) { var p = String(path).split("/"); return p.length > 1 ? p[p.length - 2] : ""; }

/** "01 Morning Arrival" → "Morning Arrival"; "first-dance" → "First dance". */
function prettyName(path) {
    var n = base(path).replace(/^\d{1,3}[\s._-]+/, "").replace(/[_]+/g, " ").replace(/\s+-\s+/g, " – ");
    if (n.indexOf(" ") < 0) n = n.replace(/-/g, " ");
    return n.length ? n.charAt(0).toUpperCase() + n.slice(1) : base(path);
}

/** Where a file lives, for chips and info: "Camera", "Downloads", "USB", "Pictures"… */
function sourceOf(path, home) {
    if (path.indexOf("/media/") === 0) return "usb";
    var rel = path.slice(home.length + 1);
    var top = rel.split("/")[0];
    if (top === "DCIM") return "camera";
    return top.toLowerCase();
}

/** Every file of `kind` under the given home folders and every USB drive (deduplicated, newest first). */
function collect(Files, dirs, kind, max) {
    var seen = {}, out = [];
    var roots = dirs.map(function (d) { return Files.home + "/" + d; });
    roots.push("/media");
    for (var i = 0; i < roots.length; i++) {
        var found = Files.find(roots[i], kind, max || 2000);
        for (var j = 0; j < found.length; j++) {
            var f = found[j];
            if (seen[f.path]) continue;
            seen[f.path] = true;
            out.push(f);
        }
    }
    out.sort(function (a, b) { return b.modified - a.modified; });
    return out;
}

function dayKey(ms) { var d = new Date(ms); return d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate(); }
/** "Today", "Yesterday", "Monday 15 December", "3 March 2025". */
function dayLabel(ms, now) {
    var k = dayKey(ms), n = new Date(now);
    if (k === dayKey(now)) return "Today";
    if (k === dayKey(now - 86400000)) return "Yesterday";
    var d = new Date(ms);
    if (now - ms < 6 * 86400000) return Qt.formatDate(d, "dddd");
    return Qt.formatDate(d, d.getFullYear() === n.getFullYear() ? "dddd d MMMM" : "d MMMM yyyy");
}
