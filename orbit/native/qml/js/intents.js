.pragma library
// Jarvis: things the tablet does by itself (no hub, no network), so the assistant works in any
// state. Returns null when the request is for the hub (Orbit / Claude).

var APPS = { orbit: "work", work: "work", agents: "agents", agent: "agents", room: "room", "conference room": "room", "front desk": "frontdesk", badges: "frontdesk",
             whatsapp: "whatsapp", inbox: "inbox", events: "events", reminders: "reminders", clock: "clock", timer: "clock", notes: "notes", devices: "devices",
             settings: "settings", browser: "browser", files: "files", calendar: "calendar", calculator: "calculator", music: "music", videos: "videos", video: "videos",
             photos: "photos", gallery: "photos", terminal: "terminal", store: "store", "app store": "store", youtube: "youtube", instagram: "instagram" };
var SCENES = { work: "work", conference: "conference", meeting: "conference", "day-of": "dayof", "day of": "dayof", event: "dayof", "front desk": "frontdesk",
               focus: "focus", night: "night", "night clock": "night", sleep: "night" };

function parse(text) {
    var t = text.toLowerCase().trim().replace(/[.!?]+$/, "").replace(/^(hey |ok |okay )?jarvis[, ]*/, "").replace(/^please /, "");
    var m;
    if ((m = /^(?:open|launch|start|show)(?: the)? (.+?)(?: app)?$/.exec(t)) && APPS[m[1]]) return { action: "open", app: APPS[m[1]], say: "Opening " + m[1] + "." };
    if ((m = /^(?:go )?home$/.exec(t))) return { action: "home", say: "Home." };
    if ((m = /(?:switch to|set|activate|start)(?: the)? (.+?)(?: scene| mode)$/.exec(t)) && SCENES[m[1]]) return { action: "scene", scene: SCENES[m[1]], say: "Switching to the " + m[1] + " scene." };
    if ((m = /^(.+?) (?:scene|mode)(?: on)?$/.exec(t)) && SCENES[m[1]]) return { action: "scene", scene: SCENES[m[1]], say: "Switching to the " + m[1] + " scene." };
    if ((m = /brightness (?:to )?(\d{1,3})/.exec(t)) || (m = /(?:set )?(?:the )?screen (?:to )?(\d{1,3}) ?%?/.exec(t))) return { action: "brightness", value: Number(m[1]), say: "Brightness " + Math.min(100, Number(m[1])) + "%." };
    if (/^(?:brighter|increase brightness|brightness up)$/.test(t)) return { action: "brightness", delta: 20, say: "Brighter." };
    if (/^(?:dimmer|darker|decrease brightness|brightness down)$/.test(t)) return { action: "brightness", delta: -20, say: "Dimmer." };
    if ((m = /volume (?:to )?(\d{1,3})/.exec(t))) return { action: "volume", value: Number(m[1]), say: "Volume " + Math.min(100, Number(m[1])) + "." };
    if (/^(?:mute|silence)$/.test(t)) return { action: "volume", value: 0, say: "Muted." };
    if (/^lock(?: the)?(?: tablet| screen)?$/.test(t)) return { action: "lock", say: "Locked." };
    if (/^(?:screen off|turn off the screen|sleep)$/.test(t)) return { action: "screenoff", say: "Screen off." };
    if ((m = /^(?:set )?(?:a )?timer (?:for )?(\d{1,3}) ?(min|minute|minutes|m|sec|second|seconds|s)?$/.exec(t)))
        return { action: "timer", seconds: Number(m[1]) * (/^s/.test(m[2] || "min") ? 1 : 60), say: "Timer for " + m[1] + " " + (/^s/.test(m[2] || "min") ? "seconds" : "minutes") + "." };
    if (/^(?:do not disturb|dnd)(?: on)?$/.test(t) || t === "quiet") return { action: "dnd", on: true, say: "Do not disturb is on." };
    if (/^(?:do not disturb|dnd) off$/.test(t)) return { action: "dnd", on: false, say: "Do not disturb is off." };
    if (/^(?:wifi|wi-fi) (on|off)$/.test(t)) return { action: "wifi", on: /on$/.test(t), say: "Wi-Fi " + (/on$/.test(t) ? "on." : "off.") };
    if (/^(?:what(?:'s| is) the )?time(?: is it)?$/.test(t) || t === "what time is it") return { action: "time" };
    if (/battery/.test(t) && t.length < 40) return { action: "battery" };
    if ((m = /^(?:search|google) (?:for )?(.+)$/.exec(t))) return { action: "web", url: "https://www.google.com/search?q=" + encodeURIComponent(m[1]), say: "Searching the web for " + m[1] + "." };
    if ((m = /^(?:play|watch) (.+) on youtube$/.exec(t))) return { action: "web", url: "https://www.youtube.com/results?search_query=" + encodeURIComponent(m[1]), say: "Finding " + m[1] + " on YouTube." };
    return null;
}
