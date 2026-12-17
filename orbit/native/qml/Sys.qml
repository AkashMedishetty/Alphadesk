pragma Singleton
import QtQuick
import Orbit

// Orbit OS system state: apps (built-in + custom manifests), the running app and recents,
// scenes, lock, do-not-disturb, the tablet's battery / Wi-Fi / brightness, auto-lock.
QtObject {
    id: sys

    // ─────────────── apps ───────────────
    // kind: "qml" (built-in, apps/<file>), "external" (Wayland window via orbit-device),
    // "web" (Chromium window for a URL), "command" (send text to Orbit), "scene".
    readonly property var builtinApps: [
        { id: "work", name: "Orbit", icon: "now", color: "#6c7cff", kind: "qml", file: "apps/WorkApp.qml", needsHub: true },
        { id: "agents", name: "Agents", icon: "sessions", color: "#9b6bff", kind: "qml", file: "apps/AgentsApp.qml", needsHub: true },
        { id: "room", name: "Room", icon: "users", color: "#2fb67c", kind: "qml", file: "apps/RoomApp.qml", needsHub: true },
        { id: "frontdesk", name: "Front Desk", icon: "user", color: "#f08a4b", kind: "qml", file: "apps/FrontDeskApp.qml" },
        { id: "whatsapp", name: "WhatsApp", icon: "whatsapp", color: "#1fae55", kind: "external", target: "whatsapp" },
        { id: "inbox", name: "Inbox", icon: "inbox", color: "#3f8cff", kind: "route", app: "work", route: "/inbox", needsHub: true },
        { id: "events", name: "Events", icon: "events", color: "#e5484d", kind: "route", app: "work", route: "/events", needsHub: true },
        { id: "reminders", name: "Reminders", icon: "reminders", color: "#e8a33a", kind: "route", app: "work", route: "/reminders", needsHub: true },
        { id: "clock", name: "Clock", icon: "clock", color: "#3a4150", kind: "qml", file: "apps/ClockApp.qml" },
        { id: "notes", name: "Notes", icon: "edit", color: "#d9a514", kind: "qml", file: "apps/NotesApp.qml" },
        { id: "devices", name: "Devices", icon: "devices", color: "#4a90a4", kind: "route", app: "work", route: "/devices", needsHub: true },
        { id: "settings", name: "Settings", icon: "settings", color: "#596273", kind: "qml", file: "apps/SettingsApp.qml" },
        { id: "mail", name: "Mail", icon: "mail", kind: "qml", file: "apps/MailApp.qml", needsHub: true },
        { id: "calendar", name: "Calendar", icon: "events", kind: "qml", file: "apps/CalendarApp.qml" },
        { id: "files", name: "Files", icon: "clipboard", kind: "qml", file: "apps/FilesApp.qml" },
        { id: "drop", name: "Drop", icon: "send", kind: "qml", file: "apps/DropApp.qml" },
        { id: "docs", name: "Documents", icon: "edit", kind: "qml", file: "apps/DocsApp.qml" },
        { id: "photos", name: "Photos", icon: "screen", kind: "qml", file: "apps/PhotosApp.qml" },
        { id: "music", name: "Music", icon: "bell", kind: "qml", file: "apps/MusicApp.qml" },
        { id: "videos", name: "Videos", icon: "play", kind: "qml", file: "apps/VideosApp.qml" },
        { id: "browser", name: "Browser", icon: "link", kind: "qml", file: "apps/BrowserApp.qml" },
        { id: "calculator", name: "Calculator", icon: "plus", kind: "qml", file: "apps/CalculatorApp.qml" },
        { id: "terminal", name: "Terminal", icon: "terminal", kind: "qml", file: "apps/TerminalApp.qml" },
        { id: "store", name: "App Store", icon: "devices", kind: "qml", file: "apps/StoreApp.qml" },
        { id: "claude", name: "Claude", icon: "spark", kind: "web", url: "https://claude.ai/" },
        { id: "chatgpt", name: "ChatGPT", icon: "sms", kind: "web", url: "https://chatgpt.com/" },
        { id: "youtube", name: "YouTube", icon: "play", kind: "web", url: "https://www.youtube.com/" },
        { id: "instagram", name: "Instagram", icon: "screen", kind: "web", url: "https://www.instagram.com/" }
    ]
    property var customApps: []
    /** Per-app launch arguments, e.g. appArgs.docs = { path } — apps read and clear their own entry. */
    property var appArgs: ({})
    function setArgs(id, args) { var a = Object.assign({}, appArgs); a[id] = args; appArgs = a; }
    /** Open a file with the app for its kind (Files.kindOf): images, audio, video, documents, text. */
    function openFile(path, kind) {
        var k = kind || Files.kindOf(path);
        var target = { image: "photos", audio: "music", video: "videos", pdf: "docs", sheet: "docs", doc: "docs", slides: "docs", text: "docs", html: "browser" }[k];
        if (!target) { Store.toast("info", "No app opens this file yet."); return; }
        setArgs(target, { path: path, kind: k });
        open(target);
    }
    /** Install / remove a user app from a manifest (kinds: web, command, route, scene). */
    function installApp(m) {
        if (!m || !m.id || !m.name || !m.kind) return false;
        Native.saveManifest("apps", m.id, JSON.stringify(m));
        customApps = customApps.filter(function (a) { return a.id !== m.id; }).concat([m]);
        Store.toast("success", m.name + " added to Home");
        return true;
    }
    function uninstallApp(id) {
        Native.saveManifest("apps", id, "");
        customApps = customApps.filter(function (a) { return a.id !== id; });
    }
    readonly property var apps: builtinApps.concat(customApps)
    function appById(id) { for (var i = 0; i < apps.length; i++) if (apps[i].id === id) return apps[i]; return null; }

    property string app: ""          // the app on screen ("" = home)
    // ─── multitasking: a second app beside (landscape) or below (portrait) the first ───
    property string splitApp: ""
    property real splitRatio: 0.5
    property string focusPane: "a"   // "a" = app, "b" = splitApp
    function openSplit(id) {
        var a = appById(id);
        if (!a || a.kind !== "qml" || id === app || !app) return false;
        var r = running.filter(function (x) { return x !== id; });
        r.push(id);
        running = r;
        splitApp = id;
        splitRatio = 0.5;
        focusPane = "b";
        switcher = false;
        shade = false;
        return true;
    }
    function closeSplit(keep) {
        // keep = "a" keeps the first app, "b" makes the second one full screen
        if (keep === "b" && splitApp) app = splitApp;
        splitApp = "";
        focusPane = "a";
    }
    readonly property string focusedApp: splitApp && focusPane === "b" ? splitApp : app

    // ─── orientation ───
    property bool portrait: false                      // set by the window
    property string orientation: Native.load("orientation") || "landscape"
    function setOrientation(o) {
        orientation = o;
        Native.save("orientation", o);
        Store.device("POST", "/rotate", { orientation: o }).then(null, function () {});
    }
    property var running: []         // qml apps kept alive, most recent last
    property var thumbs: ({})        // app id → screenshot url for the switcher
    property bool shade: false
    property bool switcher: false
    property string workRoute: ""    // a route for the Work app to open

    function open(id, route) {
        var a = appById(id);
        if (!a) return;
        shade = false;
        switcher = false;
        switch (a.kind) {
        case "external":
            Store.showApp(a.target);
            return;
        case "web":
            Store.device("POST", "/apps/web", { url: a.url }).then(null, function (e) { Store.toast("urgent", e.message); });
            return;
        case "command":
            open("work");
            Store.ask(a.text);
            return;
        case "scene":
            setScene(a.scene);
            return;
        case "route":
            open(a.app, a.route);
            return;
        }
        if (route) { if (id === "work") Store.go(route); }
        if (splitApp === id) { focusPane = "b"; return; }   // already beside: focus it
        if (splitApp && focusPane === "b") { var rr = running.filter(function (x) { return x !== id; }); rr.push(id); running = rr; splitApp = id; return; }
        var r = running.filter(function (x) { return x !== id; });
        r.push(id);
        if (r.length > 8) r.shift();
        running = r;
        app = id;
    }
    function home() { shade = false; switcher = false; assistant = false; splitApp = ""; focusPane = "a"; app = ""; }
    function close(id) {
        if (splitApp === id) splitApp = "";
        if (app === id && splitApp) { app = splitApp; splitApp = ""; }
        running = running.filter(function (x) { return x !== id; });
        var t = Object.assign({}, thumbs); delete t[id]; thumbs = t;
        if (app === id) app = "";
    }
    readonly property var recents: running.slice().reverse()

    // ─────────────── lock, idle, do-not-disturb ───────────────
    property bool locked: true
    property string pin: Native.load("pin")
    property int autoLockMin: Number(Native.load("autolock") || 10)
    property bool dnd: false
    property bool keepAwake: false   // a video or slideshow is playing: no auto-lock
    function lock() { shade = false; switcher = false; assistant = false; locked = true; }
    function unlock() { locked = false; }
    function setPin(p) { pin = p; Native.save("pin", p); }
    function setAutoLock(m) { autoLockMin = m; Native.save("autolock", String(m)); }

    property var _idle: Timer {
        interval: 15000
        repeat: true
        running: !sys.locked && !sys.keepAwake && sys.autoLockMin > 0 && sys.scene !== "conference" && sys.scene !== "frontdesk" && sys.scene !== "dayof"
        onTriggered: if (Date.now() - Native.lastInput > sys.autoLockMin * 60000) sys.lock()
    }

    // ─────────────── scenes ───────────────
    readonly property var builtinScenes: [
        { id: "work", name: "Work", icon: "now", color: "#6c7cff", app: "work", route: "/", brightness: 80, dnd: false, sub: "Everything, calm" },
        { id: "conference", name: "Conference room", icon: "users", color: "#2fb67c", app: "room", brightness: 90, dnd: true, kiosk: true, sub: "Room display, no lock" },
        { id: "dayof", name: "Event day-of", icon: "play", color: "#e5484d", app: "work", route: "dayof", brightness: 100, dnd: true, sub: "Run-sheet, big buttons" },
        { id: "frontdesk", name: "Front desk", icon: "user", color: "#f08a4b", app: "frontdesk", brightness: 100, dnd: true, kiosk: true, sub: "Check-in and badges" },
        { id: "focus", name: "Focus", icon: "moon", color: "#8b5cf6", app: "work", route: "/", brightness: 60, dnd: true, sub: "Only urgent alerts" },
        { id: "night", name: "Night clock", icon: "clock", color: "#3a4150", app: "", brightness: 4, dnd: true, sub: "Dim bedside clock", night: true }
    ]
    property var customScenes: []
    readonly property var scenes: builtinScenes.concat(customScenes)
    property string scene: Native.load("scene") || "work"
    readonly property var sceneInfo: { for (var i = 0; i < scenes.length; i++) if (scenes[i].id === scene) return scenes[i]; return builtinScenes[0]; }
    property bool night: false

    function setScene(id) {
        var s = null;
        for (var i = 0; i < scenes.length; i++) if (scenes[i].id === id) s = scenes[i];
        if (!s) return;
        scene = id;
        Native.save("scene", id);
        dnd = !!s.dnd;
        shade = false;
        switcher = false;
        if (s.theme) Store.setTheme(s.theme);
        if (s.brightness) setBrightness(s.brightness);
        night = !!s.night;
        if (s.night) return;
        if (s.route === "dayof") {
            var live = Store.events.filter(function (e) { return e.status === "live"; })[0];
            open("work", live ? "/events/" + live.id + "/live" : "/events");
        } else if (s.app) open(s.app, s.route);
        else home();
        Store.toast("info", s.name + " scene");
    }
    function wake() { night = false; setScene("work"); }

    // ─────────────── screen + hardware keys ───────────────
    property bool screenOff: false
    property int volume: Number(Native.load("volume") || 70)
    property double volumeShownAt: 0
    function setScreen(on) {
        screenOff = !on;
        Store.device("POST", "/screen", { on: on }).then(null, function () {});
    }
    function hardKey(cmd) {
        switch (cmd) {
        case "power":
            if (screenOff) { setScreen(true); Store.showApp("orbit"); }
            else { lock(); setScreen(false); }
            break;
        case "volup": case "voldown":
            if (screenOff) { setScreen(true); Store.showApp("orbit"); break; }
            volume = Math.max(0, Math.min(100, volume + (cmd === "volup" ? 6 : -6)));
            Native.save("volume", String(volume));
            volumeShownAt = Date.now();
            Store.device("POST", "/volume", { percent: volume }).then(null, function () {});
            break;
        case "home":
            Store.showApp("orbit");
            if (screenOff) setScreen(true);
            break;
        case "assistant":
            Store.showApp("orbit");
            if (screenOff) setScreen(true);
            assistant = true;
            break;
        }
    }
    property bool assistant: false

    // A system timer (Jarvis "timer 10 minutes", Clock app): alerts wherever you are.
    property double timerEnd: 0
    function startTimer(seconds) { timerEnd = Date.now() + seconds * 1000; }
    property var _timer: Timer {
        interval: 500
        repeat: true
        running: sys.timerEnd > 0
        onTriggered: if (Date.now() >= sys.timerEnd) { sys.timerEnd = 0; if (sys.screenOff) sys.setScreen(true); Store.toast("urgent", "⏰ Timer done", undefined, 0); }
    }
    property var _keys: Connections {
        target: Native
        function onCommand(name) { sys.hardKey(name); }
        // A touch on a dark screen (the shell still gets it) wakes it to the lock screen.
        function onLastInputChanged() { if (sys.screenOff) sys.setScreen(true); }
    }
    // Locked and untouched for a minute: screen off (not in room / front desk / day-of / night clock).
    property var _dim: Timer {
        interval: 20000
        repeat: true
        running: sys.locked && !sys.screenOff && !sys.night && !sys.sceneInfo.kiosk && sys.scene !== "dayof"
        onTriggered: if (Date.now() - Native.lastInput > 60000) sys.setScreen(false)
    }

    // ─────────────── the tablet (orbit-device) ───────────────
    property var status: null
    property int brightness: 80
    readonly property int battery: status && status.battery.percent !== null ? status.battery.percent : -1
    readonly property bool charging: !!(status && status.battery.charging)
    readonly property bool wifiOn: !!(status && status.wifi.enabled)
    readonly property string ssid: status && status.wifi.ssid ? status.wifi.ssid : ""
    readonly property int signal: status && status.wifi.signal !== null ? status.wifi.signal : -1
    function refresh() {
        Store.device("GET", "/status").then(function (r) {
            sys.status = r;
            if (r.brightness) sys.brightness = r.brightness.percent;
        }, function () {});
    }
    property var _brightTimer: Timer { interval: 60; onTriggered: Store.device("POST", "/brightness", { percent: sys.brightness }).then(null, function () {}) }
    function setBrightness(p) { brightness = Math.max(3, Math.min(100, Math.round(p))); _brightTimer.restart(); }
    property var _poll: Timer { interval: 30000; running: true; repeat: true; triggeredOnStart: true; onTriggered: sys.refresh() }

    Component.onCompleted: {
        customApps = Native.manifests("apps").filter(function (a) { return a.id && a.name && a.kind; });
        customScenes = Native.manifests("scenes").filter(function (s) { return s.id && s.name; });
        if (Native.env("ORBIT_UNLOCKED") === "1") locked = false;
        Store.device("POST", "/rotate", { orientation: orientation }).then(null, function () {});
        // a fresh shell starts with the panel on (a previous session may have left it off)
        Store.device("POST", "/screen", { on: true }).then(null, function () {});
    }
}
