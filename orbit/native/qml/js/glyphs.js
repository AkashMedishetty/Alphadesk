.pragma library
// Extra 24×24 round-capped monoline glyphs for the Files, Calendar, Calculator, Terminal, Store and
// Browser apps (same drawing rules as js/icons.js; unknown names fall back to that set).
.import "icons.js" as I

var GLYPHS = {
 "folder": "<path d=\"M3.5 7.5A2 2 0 0 1 5.5 5.5h3.8l2 2.2h7.2a2 2 0 0 1 2 2v7.8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z\"/>",
 "file": "<path d=\"M6.5 3.5h7l4 4v11a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2v-13a2 2 0 0 1 2-2z\"/><path d=\"M13.5 3.5v4h4\"/>",
 "image": "<rect x=\"3.5\" y=\"4.5\" width=\"17\" height=\"15\" rx=\"2.5\"/><circle cx=\"9\" cy=\"10\" r=\"1.6\"/><path d=\"M20.5 15.5l-5-4.5-8.5 8.5\"/>",
 "music": "<path d=\"M9 17.5V6l10-2v11.5\"/><circle cx=\"6.6\" cy=\"17.5\" r=\"2.4\"/><circle cx=\"16.6\" cy=\"15.5\" r=\"2.4\"/>",
 "video": "<rect x=\"3\" y=\"6\" width=\"13\" height=\"12\" rx=\"2.2\"/><path d=\"M16 10.5l5-3v9l-5-3\"/>",
 "doc": "<path d=\"M6.5 3.5h7l4 4v11a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2v-13a2 2 0 0 1 2-2z\"/><path d=\"M13.5 3.5v4h4M8.5 12.5h7M8.5 16h5\"/>",
 "grid": "<rect x=\"4\" y=\"4\" width=\"6.5\" height=\"6.5\" rx=\"1.6\"/><rect x=\"13.5\" y=\"4\" width=\"6.5\" height=\"6.5\" rx=\"1.6\"/><rect x=\"4\" y=\"13.5\" width=\"6.5\" height=\"6.5\" rx=\"1.6\"/><rect x=\"13.5\" y=\"13.5\" width=\"6.5\" height=\"6.5\" rx=\"1.6\"/>",
 "list": "<path d=\"M9 6.5h11M9 12h11M9 17.5h11\"/><circle cx=\"4.6\" cy=\"6.5\" r=\"1.1\" fill=\"currentColor\" stroke=\"none\"/><circle cx=\"4.6\" cy=\"12\" r=\"1.1\" fill=\"currentColor\" stroke=\"none\"/><circle cx=\"4.6\" cy=\"17.5\" r=\"1.1\" fill=\"currentColor\" stroke=\"none\"/>",
 "home": "<path d=\"M4 11l8-6.5 8 6.5\"/><path d=\"M6.5 9.5v9a1.5 1.5 0 0 0 1.5 1.5h8a1.5 1.5 0 0 0 1.5-1.5v-9\"/>",
 "download": "<path d=\"M12 4v11M7.5 10.5L12 15l4.5-4.5\"/><path d=\"M5 19.5h14\"/>",
 "usb": "<rect x=\"7.5\" y=\"9\" width=\"9\" height=\"11.5\" rx=\"2\"/><path d=\"M9.5 9V4h5v5\"/><path d=\"M11 6.3h.01M13 6.3h.01\"/>",
 "sort": "<path d=\"M7 5v14M4 16l3 3 3-3\"/><path d=\"M14 7h6M14 12h4.5M14 17h3\"/>",
 "share": "<path d=\"M12 15V4M8 7.5L12 4l4 3.5\"/><path d=\"M7 11H6a2 2 0 0 0-2 2v5.5a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V13a2 2 0 0 0-2-2h-1\"/>",
 "move": "<path d=\"M4 12h13M13 7.5l4.5 4.5-4.5 4.5\"/><path d=\"M20 5v14\"/>",
 "paste": "<rect x=\"5\" y=\"5\" width=\"14\" height=\"16\" rx=\"2.2\"/><path d=\"M9 5V3.8h6V5\"/><path d=\"M12 10v6.5M9.3 13.8L12 16.5l2.7-2.7\"/>",
 "folderplus": "<path d=\"M3.5 7.5A2 2 0 0 1 5.5 5.5h3.8l2 2.2h7.2a2 2 0 0 1 2 2v7.8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z\"/><path d=\"M12 11v5M9.5 13.5h5\"/>",
 "selectall": "<rect x=\"4\" y=\"4\" width=\"16\" height=\"16\" rx=\"4\"/><path d=\"M8.5 12.2l2.4 2.4 4.6-5\"/>",
 "up": "<path d=\"M6 15l6-6 6 6\"/>",
 "left": "<path d=\"M15 6l-6 6 6 6\"/>",
 "right": "<path d=\"M9 6l6 6-6 6\"/>",
 "globe": "<circle cx=\"12\" cy=\"12\" r=\"8.5\"/><path d=\"M3.5 12h17M12 3.5c2.6 2.4 3.8 5.2 3.8 8.5s-1.2 6.1-3.8 8.5c-2.6-2.4-3.8-5.2-3.8-8.5s1.2-6.1 3.8-8.5z\"/>",
 "bag": "<path d=\"M5 8.5h14l-1 11a1.5 1.5 0 0 1-1.5 1.4h-9A1.5 1.5 0 0 1 6 19.5z\"/><path d=\"M9 8.5V7a3 3 0 0 1 6 0v1.5\"/>",
 "backspace": "<path d=\"M9 5.5h10a1.5 1.5 0 0 1 1.5 1.5v10a1.5 1.5 0 0 1-1.5 1.5H9L3.5 12z\"/><path d=\"M11.5 9.5l5 5M16.5 9.5l-5 5\"/>",
 "history": "<path d=\"M4.5 12a7.5 7.5 0 1 0 2.2-5.3\"/><path d=\"M4 4.5v3.2h3.2\"/><path d=\"M12 8v4.2l2.8 1.8\"/>",
 "eraser": "<path d=\"M8.5 19.5h11\"/><path d=\"M4.6 14.6l8.8-8.8a2 2 0 0 1 2.8 0l2.6 2.6a2 2 0 0 1 0 2.8l-7.3 7.3a2 2 0 0 1-1.4.6H8.5a2 2 0 0 1-1.4-.6l-2.5-2.5a1 1 0 0 1 0-1.4z\"/>",
 "star": "<path d=\"M12 4l2.4 5 5.3.6-3.9 3.6 1 5.3L12 15.9l-4.8 2.6 1-5.3-3.9-3.6 5.3-.6z\"/>",
 "bookmark": "<path d=\"M7 4.5h10a1 1 0 0 1 1 1v14l-6-3.8-6 3.8v-14a1 1 0 0 1 1-1z\"/>",
 "tabs": "<rect x=\"3.5\" y=\"7\" width=\"13.5\" height=\"12.5\" rx=\"2.2\"/><path d=\"M7 7V5.8A1.8 1.8 0 0 1 8.8 4h9.4A1.8 1.8 0 0 1 20 5.8v9.4a1.8 1.8 0 0 1-1.8 1.8H17\"/>"
};

function has(name) { return GLYPHS.hasOwnProperty(name) || I.ICONS.hasOwnProperty(name); }

/** SVG data URL, same contract as icons.js url(name, color, stroke). */
function url(name, color, stroke) {
    if (!GLYPHS.hasOwnProperty(name)) return I.url(name, color, stroke);
    var c = String(color);
    var op = 1;
    if (c.length === 9) { op = parseInt(c.substr(1, 2), 16) / 255; c = "#" + c.substr(3); }
    var inner = GLYPHS[name].split("currentColor").join(c);
    var svg = "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"" + c + "\" stroke-opacity=\"" + op + "\" stroke-width=\"" + (stroke || 1.75) + "\" stroke-linecap=\"round\" stroke-linejoin=\"round\">" + inner + "</svg>";
    return "data:image/svg+xml;utf8," + encodeURIComponent(svg);
}

/** The glyph for a Files kind. */
function forKind(kind) {
    switch (kind) {
    case "folder": return "folder";
    case "image": return "image";
    case "audio": return "music";
    case "video": return "video";
    case "pdf": case "doc": case "text": case "sheet": case "slides": return "doc";
    case "html": return "globe";
    default: return "file";
    }
}
