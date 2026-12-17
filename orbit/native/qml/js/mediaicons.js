.pragma library
.import "icons.js" as Base
// Media icons for Photos, Music and Videos: 24x24 monolines in the same style as icons.js
// (stroke 2, round caps). Names not found here fall through to icons.js.

var ICONS = {
 "pause": "<path d=\"M9 6v12M15 6v12\"/>",
 "next": "<path d=\"M6.5 6.5v11l8.5-5.5z\"/><path d=\"M18.5 6v12\"/>",
 "prev": "<path d=\"M17.5 6.5v11L9 12z\"/><path d=\"M5.5 6v12\"/>",
 "shuffle": "<path d=\"M4 7h3c3.4 0 4.6 10 8 10h5M17.5 14.5L20 17l-2.5 2.5M4 17h3c1.3 0 2.2-1.4 3-3.2M13.6 9.6C14.3 8.1 15 7 16 7h4M17.5 4.5L20 7l-2.5 2.5\"/>",
 "repeat": "<path d=\"M4.5 11.5V9.5A2.5 2.5 0 0 1 7 7h12.5M17 4.5L19.5 7 17 9.5M19.5 12.5v2a2.5 2.5 0 0 1-2.5 2.5H4.5M7 19.5L4.5 17 7 14.5\"/>",
 "repeat1": "<path d=\"M4.5 11.5V9.5A2.5 2.5 0 0 1 7 7h12.5M17 4.5L19.5 7 17 9.5M19.5 12.5v2a2.5 2.5 0 0 1-2.5 2.5H4.5M7 19.5L4.5 17 7 14.5\"/><circle cx=\"12\" cy=\"12\" r=\"1.7\" fill=\"currentColor\" stroke=\"none\"/>",
 "queue": "<path d=\"M4 6.5h16M4 12h16M4 17.5h9\"/><circle cx=\"18\" cy=\"17.5\" r=\"1.7\" fill=\"currentColor\" stroke=\"none\"/>",
 "music": "<path d=\"M9 18V5.8l10-2.3V16\"/><circle cx=\"6.5\" cy=\"18\" r=\"2.5\"/><circle cx=\"16.5\" cy=\"16\" r=\"2.5\"/>",
 "image": "<rect x=\"3.5\" y=\"4.5\" width=\"17\" height=\"15\" rx=\"2.5\"/><circle cx=\"9\" cy=\"10\" r=\"1.6\"/><path d=\"M4 17l5-4.5 4 3.5 3-2.5 4 3.5\"/>",
 "film": "<rect x=\"3.5\" y=\"5\" width=\"17\" height=\"14\" rx=\"2.5\"/><path d=\"M10.2 9.3v5.4l4.3-2.7z\"/>",
 "fullscreen": "<path d=\"M4 9V5.5A1.5 1.5 0 0 1 5.5 4H9M15 4h3.5A1.5 1.5 0 0 1 20 5.5V9M20 15v3.5a1.5 1.5 0 0 1-1.5 1.5H15M9 20H5.5A1.5 1.5 0 0 1 4 18.5V15\"/>",
 "exitfull": "<path d=\"M9 4v3.5A1.5 1.5 0 0 1 7.5 9H4M15 4v3.5A1.5 1.5 0 0 0 16.5 9H20M20 15h-3.5a1.5 1.5 0 0 0-1.5 1.5V20M4 15h3.5A1.5 1.5 0 0 1 9 16.5V20\"/>",
 "back10": "<path d=\"M4.5 12a7.5 7.5 0 1 0 2.2-5.3\"/><path d=\"M4.5 4.5v4h4\"/>",
 "fwd10": "<path d=\"M19.5 12a7.5 7.5 0 1 1-2.2-5.3\"/><path d=\"M19.5 4.5v4h-4\"/>",
 "cast": "<rect x=\"3\" y=\"4.5\" width=\"18\" height=\"12.5\" rx=\"2\"/><path d=\"M8.5 20.5h7\"/><circle cx=\"12\" cy=\"10.75\" r=\"2\" fill=\"currentColor\" stroke=\"none\"/>",
 "fit": "<rect x=\"3.5\" y=\"5\" width=\"17\" height=\"14\" rx=\"2\"/><rect x=\"8\" y=\"8.5\" width=\"8\" height=\"7\" rx=\"1\"/>",
 "fill": "<rect x=\"3.5\" y=\"5\" width=\"17\" height=\"14\" rx=\"2\"/><path d=\"M7 10.5V8.5h3M17 10.5V8.5h-3M7 13.5v2h3M17 13.5v2h-3\"/>",
 "grid": "<rect x=\"4\" y=\"4\" width=\"7\" height=\"7\" rx=\"1.5\"/><rect x=\"13\" y=\"4\" width=\"7\" height=\"7\" rx=\"1.5\"/><rect x=\"4\" y=\"13\" width=\"7\" height=\"7\" rx=\"1.5\"/><rect x=\"13\" y=\"13\" width=\"7\" height=\"7\" rx=\"1.5\"/>",
 "slideshow": "<rect x=\"3.5\" y=\"4\" width=\"17\" height=\"12.5\" rx=\"2\"/><path d=\"M10.4 7.6v5.3l4.2-2.65z\"/><circle cx=\"8\" cy=\"20.2\" r=\"1.2\" fill=\"currentColor\" stroke=\"none\"/><circle cx=\"12\" cy=\"20.2\" r=\"1.2\" fill=\"currentColor\" stroke=\"none\"/><circle cx=\"16\" cy=\"20.2\" r=\"1.2\" fill=\"currentColor\" stroke=\"none\"/>",
 "volume": "<path d=\"M4 9.5h3.5L12 6v12l-4.5-3.5H4z\"/><path d=\"M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11\"/>",
 "usb": "<rect x=\"7\" y=\"9\" width=\"10\" height=\"12\" rx=\"2\"/><path d=\"M9 9V3.5h6V9\"/><path d=\"M11 6h.01M13 6h.01\"/>",
 "folder": "<path d=\"M3.5 7.5A1.5 1.5 0 0 1 5 6h4.5l2 2H19a1.5 1.5 0 0 1 1.5 1.5v8A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5z\"/>",
 "album": "<circle cx=\"12\" cy=\"12\" r=\"8.5\"/><circle cx=\"12\" cy=\"12\" r=\"2\" fill=\"currentColor\" stroke=\"none\"/>"
};

function has(name) { return ICONS.hasOwnProperty(name); }

/** SVG data URL for an icon in a colour; falls back to the shared icon set. */
function url(name, color, stroke) {
    if (!has(name)) return Base.url(name, color, stroke);
    var inner = ICONS[name];
    var c = String(color);
    var op = 1;
    if (c.length === 9) { op = parseInt(c.substr(1, 2), 16) / 255; c = "#" + c.substr(3); }
    inner = inner.split("currentColor").join(c);
    var svg = "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"" + c + "\" stroke-opacity=\"" + op + "\" stroke-width=\"" + (stroke || 1.75) + "\" stroke-linecap=\"round\" stroke-linejoin=\"round\">" + inner + "</svg>";
    return "data:image/svg+xml;utf8," + encodeURIComponent(svg);
}
