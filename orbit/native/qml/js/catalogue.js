.pragma library
// App Store catalogue: curated web apps, scenes and Orbit shortcuts that can be added to Home.
// Each entry is an app manifest (Sys.installApp) plus `cat` and `blurb` for the store.
//   web:      { id, name, icon, color, kind: "web", url }
//   scene:    { id, name, icon, color, kind: "scene", scene }   (an id from Sys.scenes)
//   command:  { id, name, icon, color, kind: "command", text }  (asks Orbit)
// Icons are names from js/icons.js. Ids are lowercase a-z0-9- and must not clash with built-in apps.

var CATEGORIES = [
    { id: "work", name: "Work" },
    { id: "meet", name: "Meetings" },
    { id: "create", name: "Create" },
    { id: "ai", name: "Assistants" },
    { id: "listen", name: "Listen" },
    { id: "go", name: "Travel and food" },
    { id: "scenes", name: "Scenes" },
    { id: "shortcuts", name: "Orbit shortcuts" }
];

var BRAND = "#2A0D6E";

var APPS = [
    // work
    { id: "gmail", name: "Gmail", icon: "mail", kind: "web", url: "https://mail.google.com/", cat: "work", blurb: "Email from your Google account" },
    { id: "google-calendar", name: "Google Calendar", icon: "events", kind: "web", url: "https://calendar.google.com/", cat: "work", blurb: "Your Google schedule, in a window" },
    { id: "google-drive", name: "Google Drive", icon: "clipboard", kind: "web", url: "https://drive.google.com/", cat: "work", blurb: "Files, Docs and Sheets" },
    { id: "notion", name: "Notion", icon: "edit", kind: "web", url: "https://www.notion.so/", cat: "work", blurb: "Notes, wikis and project pages" },
    { id: "slack", name: "Slack", icon: "slack", kind: "web", url: "https://app.slack.com/client", cat: "work", blurb: "Team channels and messages" },
    { id: "trello", name: "Trello", icon: "sessions", kind: "web", url: "https://trello.com/", cat: "work", blurb: "Boards and cards for every event" },
    { id: "asana", name: "Asana", icon: "approvals", kind: "web", url: "https://app.asana.com/", cat: "work", blurb: "Tasks and timelines" },
    // meetings
    { id: "zoom", name: "Zoom", icon: "screen", kind: "web", url: "https://app.zoom.us/wc", cat: "meet", blurb: "Join or start a Zoom meeting" },
    { id: "google-meet", name: "Google Meet", icon: "users", kind: "web", url: "https://meet.google.com/", cat: "meet", blurb: "Video calls from Google" },
    { id: "teams", name: "Microsoft Teams", icon: "users", kind: "web", url: "https://teams.microsoft.com/", cat: "meet", blurb: "Chat and meetings for Microsoft 365" },
    // create
    { id: "canva", name: "Canva", icon: "spark", kind: "web", url: "https://www.canva.com/", cat: "create", blurb: "Invites, signage and social posts" },
    { id: "figma", name: "Figma", icon: "edit", kind: "web", url: "https://www.figma.com/", cat: "create", blurb: "Design files and prototypes" },
    // assistants
    { id: "chatgpt", name: "ChatGPT", icon: "spark", kind: "web", url: "https://chatgpt.com/", cat: "ai", blurb: "OpenAI's assistant" },
    { id: "claude", name: "Claude", icon: "spark", kind: "web", url: "https://claude.ai/", cat: "ai", blurb: "Anthropic's assistant" },
    // listen
    { id: "spotify", name: "Spotify", icon: "play", kind: "web", url: "https://open.spotify.com/", cat: "listen", blurb: "Music and playlists for the room" },
    { id: "youtube-music", name: "YouTube Music", icon: "play", kind: "web", url: "https://music.youtube.com/", cat: "listen", blurb: "Songs, albums and mixes" },
    // travel and food
    { id: "google-maps", name: "Maps", icon: "pin", kind: "web", url: "https://www.google.com/maps", cat: "go", blurb: "Directions to the venue" },
    { id: "uber", name: "Uber", icon: "pin", kind: "web", url: "https://m.uber.com/", cat: "go", blurb: "Book a ride for guests or crew" },
    { id: "swiggy", name: "Swiggy", icon: "wallet", kind: "web", url: "https://www.swiggy.com/", cat: "go", blurb: "Food delivery for the team" },
    { id: "zomato", name: "Zomato", icon: "wallet", kind: "web", url: "https://www.zomato.com/", cat: "go", blurb: "Restaurants and delivery" },
    // scenes (shortcuts that switch the whole tablet)
    { id: "scene-conference", name: "Conference room", icon: "users", kind: "scene", scene: "conference", cat: "scenes", blurb: "Room display, no lock" },
    { id: "scene-dayof", name: "Event day-of", icon: "play", kind: "scene", scene: "dayof", cat: "scenes", blurb: "Run-sheet with big buttons" },
    { id: "scene-frontdesk", name: "Front desk", icon: "user", kind: "scene", scene: "frontdesk", cat: "scenes", blurb: "Check-in and badges" },
    { id: "scene-focus", name: "Focus", icon: "moon", kind: "scene", scene: "focus", cat: "scenes", blurb: "Only urgent alerts" },
    { id: "scene-night", name: "Night clock", icon: "clock", kind: "scene", scene: "night", cat: "scenes", blurb: "Dim bedside clock" },
    // Orbit shortcuts (ask Orbit in one tap)
    { id: "ask-brief", name: "Daily brief", icon: "now", kind: "command", text: "What needs my attention today?", cat: "shortcuts", blurb: "“What needs my attention today?”" },
    { id: "ask-late", name: "Who's late?", icon: "clock", kind: "command", text: "Who's late?", cat: "shortcuts", blurb: "Vendors and crew running behind" },
    { id: "ask-vendors", name: "Vendor update", icon: "whatsapp", kind: "command", text: "Draft a WhatsApp to the vendors with today's timings", cat: "shortcuts", blurb: "Drafts a WhatsApp for your approval" }
];

/** A manifest for Sys.installApp (store-only fields dropped). */
function manifest(a) {
    var m = { id: a.id, name: a.name, icon: a.icon, color: a.color || BRAND, kind: a.kind };
    if (a.url) m.url = a.url;
    if (a.scene) m.scene = a.scene;
    if (a.text) m.text = a.text;
    if (a.tint) m.tint = true;
    return m;
}

function host(u) { var m = /^https?:\/\/([^\/]+)/.exec(u || ""); return m ? m[1].replace(/^www\./, "") : ""; }

/** What an entry does, in a few words. */
function detail(a) {
    if (a.kind === "web") return host(a.url);
    if (a.kind === "scene") return "Scene";
    if (a.kind === "command") return "Asks Orbit";
    if (a.kind === "route") return "Opens in Orbit";
    return a.kind;
}

/** A free app id from a name: lowercase a-z0-9-, not taken by `taken(id)`. */
function slug(name, taken) {
    var base = String(name || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32) || "site";
    var id = base, n = 2;
    while (taken(id)) id = base + "-" + n++;
    return id;
}

/** Colours for user sites: mid tones that read on both the warm day and the night ink. */
var PALETTE = [
    { name: "Brand", color: BRAND, tint: false },
    { name: "Electric blue", color: "#2563EB", tint: true },
    { name: "Lilac", color: "#7C5CE6", tint: true },
    { name: "Teal", color: "#12928F", tint: true },
    { name: "Green", color: "#1B8A55", tint: true },
    { name: "Amber", color: "#C27A0E", tint: true },
    { name: "Coral", color: "#D9534A", tint: true }
];

/** Icons offered for a site (names from js/icons.js). */
var ICONS = ["link", "mail", "events", "clipboard", "edit", "sessions", "users", "user", "screen", "play", "spark", "pin",
             "wallet", "phone", "bell", "now", "inbox", "devices", "bolt", "approvals", "clock", "moon", "sun", "search"];
