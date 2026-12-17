.pragma library
// Documents app helpers: kinds, labels, sizes, times.

var KINDS = ["pdf", "sheet", "doc", "slides", "text"];
var FILTERS = [
    { id: "all", name: "All" },
    { id: "pdf", name: "PDF" },
    { id: "sheet", name: "Sheets" },
    { id: "doc", name: "Docs" },
    { id: "slides", name: "Slides" },
    { id: "text", name: "Text" }
];
var KIND_NAME = { pdf: "PDF", sheet: "Spreadsheet", doc: "Document", slides: "Presentation", text: "Text" };

function ext(name) {
    var i = String(name).lastIndexOf(".");
    return i < 0 ? "" : String(name).slice(i + 1).toUpperCase();
}
function base(name) {
    var n = String(name).split("/").pop();
    var i = n.lastIndexOf(".");
    return i <= 0 ? n : n.slice(0, i);
}
function fileName(path) { return String(path).split("/").pop(); }
function parent(path) { var p = String(path).split("/"); p.pop(); return p.join("/") || "/"; }

function size(b) {
    if (b < 1024) return b + " B";
    if (b < 1024 * 1024) return Math.round(b / 1024) + " KB";
    return (b / 1024 / 1024).toFixed(b < 10 * 1024 * 1024 ? 1 : 0) + " MB";
}
function ago(ms, now) {
    var d = Math.max(0, (now || Date.now()) - ms) / 1000;
    if (d < 60) return "just now";
    if (d < 3600) return Math.floor(d / 60) + " min ago";
    if (d < 86400) return Math.floor(d / 3600) + " h ago";
    if (d < 86400 * 7) return Math.floor(d / 86400) + " d ago";
    return Qt.formatDate(new Date(ms), "d MMM yyyy");
}
function pad2(n) { return n < 10 ? "0" + n : String(n); }
function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
