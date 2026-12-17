.pragma library
// Orbit Drop: small formatting helpers shared by the Drop app and the shell's incoming prompt.

function size(b) {
    b = Number(b) || 0;
    if (b < 1000) return b + " B";
    var u = ["KB", "MB", "GB", "TB"], i = -1;
    do { b /= 1000; i++; } while (b >= 1000 && i < u.length - 1);
    return (b >= 100 ? Math.round(b) : b.toFixed(1)) + " " + u[i];
}

/** Icon for a LocalSend peer: deviceType (mobile | desktop | web | headless | server) + model. */
function peerIcon(p) {
    if (!p) return "devices";
    var m = String(p.deviceModel || p.peerModel || "").toLowerCase();
    var t = p.deviceType || p.peerType || "desktop";
    if (/ipad|tab/.test(m)) return "tablet";
    if (t === "mobile") return "mobile";
    if (t === "web") return "link";
    if (t === "headless" || t === "server") return "terminal";
    return "laptop";
}

/** A short platform label ("MACOS", "IPHONE") for the mono caption under a device's name. */
function peerModel(p) {
    if (!p) return "";
    var m = p.deviceModel || "";
    if (m) return m;
    return { mobile: "Phone", desktop: "Computer", web: "Browser", headless: "Terminal", server: "Server" }[p.deviceType] || "Device";
}

/** Icon for a file by MIME type or name. */
function fileIcon(f) {
    var t = String(f.fileType || "");
    var n = String(f.name || f.fileName || "").toLowerCase();
    if (f.kind === "text") return "edit";
    if (/^image\//.test(t) || /\.(png|jpe?g|gif|webp|heic|svg)$/.test(n)) return "screen";
    if (/^video\//.test(t) || /\.(mp4|mov|mkv|webm|m4v)$/.test(n)) return "play";
    if (/^audio\//.test(t) || /\.(mp3|m4a|wav|flac|ogg|opus|aac)$/.test(n)) return "bell";
    if (/pdf|word|text|document|presentation|sheet/.test(t) || /\.(pdf|docx?|txt|md|pptx?|xlsx?|key|csv)$/.test(n)) return "edit";
    return "clipboard";
}

function base(p) { var s = String(p || ""); var i = s.lastIndexOf("/"); return i >= 0 ? s.slice(i + 1) : s; }

function isUrl(s) { return /^https?:\/\/\S+$/i.test(String(s || "").trim()); }

/** "Waiting for … to accept", "12.4 of 40 MB", "Sent" — the status line of a transfer. */
function transferLine(x) {
    var to = x.direction === "out";
    switch (x.state) {
    case "preparing": return "Preparing";
    case "waiting": return "Waiting for " + x.peer + " to accept";
    case "sending": case "receiving": return size(x.done) + " of " + size(x.total);
    case "done": return to ? (x.kind === "text" ? "Delivered" : "Sent") : (x.error ? x.error : "Received");
    case "declined": return "Declined by " + x.peer;
    case "cancelled": return "Cancelled";
    case "failed": return x.error || "Did not finish";
    }
    return x.state;
}
function active(x) { return ["preparing", "waiting", "sending", "receiving"].indexOf(x.state) >= 0; }
