import QtQuick
import QtQuick.Window
import Orbit

// Orbit OS: status bar, home, apps, lock screen, shade, switcher, night clock, edge gestures,
// keyboard and toasts. Apps live in apps/; the work app is apps/WorkApp.qml.
Window {
    id: win
    width: 960
    height: Number(Native.env("ORBIT_TEST_HEIGHT") || 600)
    visible: true
    color: "#0b0d14"
    title: "Orbit"
    visibility: Native.env("ORBIT_WINDOWED") === "1" ? Window.Windowed : Window.FullScreen

    readonly property bool firstRun: !Store.token
    readonly property bool gesturesOn: !Sys.locked && !Sys.night && !firstRun
    readonly property bool onHome: Sys.app === ""

    function appLoader(id) {
        for (var i = 0; i < host.children.length; i++) { var c = host.children[i]; if (c.appId === id) return c; }
        return null;
    }
    /** Screenshot the app on screen (for the switcher), then run `then`. */
    function leaveApp(then) {
        var l = Sys.app ? appLoader(Sys.app) : null;
        var id = Sys.app;
        if (!l || !l.item) { then(); return; }
        var done = false;
        var finish = function () { if (!done) { done = true; then(); } };
        l.item.grabToImage(function (r) { var t = Object.assign({}, Sys.thumbs); t[id] = r.url; Sys.thumbs = t; finish(); }, Qt.size(480, 290));
        Qt.callLater(function () { Qt.callLater(finish); });
    }
    function goHome() {
        if (Sys.sceneInfo.kiosk && Sys.pin) { Sys.lock(); return; }
        leaveApp(Sys.home);
    }
    function openSwitcher() { leaveApp(function () { Sys.switcher = true; }); }
    function goBack() {
        var l = Sys.app ? appLoader(Sys.app) : null;
        if (l && l.item && l.item.back && l.item.back()) return;
        if (Sys.app) goHome();
    }

    Item {
        id: root
        anchors.left: parent.left
        anchors.right: parent.right
        anchors.top: parent.top
        anchors.bottom: kb.top

        Wallpaper { anchors.fill: parent }

        Home {
            anchors.top: bar.bottom
            anchors.bottom: parent.bottom
            width: parent.width
            visible: win.onHome
        }

        // Running apps (kept alive); the one on screen is visible.
        Item {
            id: host
            anchors.top: bar.bottom
            anchors.bottom: parent.bottom
            width: parent.width
            Repeater {
                model: Sys.running
                Loader {
                    id: ld
                    required property string modelData
                    readonly property string appId: modelData
                    readonly property var app: Sys.appById(modelData)
                    width: host.width
                    height: host.height
                    visible: Sys.app === appId
                    source: app && app.kind === "qml" ? app.file : (app && app.qml ? "file://" + app.qml : "")
                    onVisibleChanged: if (visible) openAnim.restart()
                    Rectangle { anchors.fill: parent; color: Theme.bg; z: -1 }
                    NumberAnimation { id: openAnim; target: ld; property: "opacity"; from: 0.5; to: 1; duration: 140 }
                }
            }
        }

        StatusBar {
            id: bar
            width: parent.width
            onWallpaper: win.onHome
        }

        // Home indicator
        Rectangle {
            visible: win.gesturesOn
            anchors.horizontalCenter: parent.horizontalCenter
            anchors.bottom: parent.bottom
            anchors.bottomMargin: 5
            width: 120; height: 4; radius: 2
            color: win.onHome ? "#ffffff" : Theme.text
            opacity: 0.35
            z: 30
        }

        Toasts { anchors.fill: parent; z: 60 }
        VolumeOsd { z: 99; anchors.right: parent.right; anchors.rightMargin: 18; anchors.verticalCenter: parent.verticalCenter }
        // Screen off: black (the panel itself is powered down by orbit-device)
        Rectangle { anchors.fill: parent; z: 120; color: "black"; visible: Sys.screenOff }

        Shade { anchors.fill: parent; z: 70; visible: Sys.shade || panelMoving; property bool panelMoving: false }
        Switcher { anchors.fill: parent; z: 70; visible: Sys.switcher }

        // ── edge gestures ──
        // bottom: swipe up → home; long swipe or swipe-and-hold → app switcher
        MouseArea {
            id: bottomEdge
            enabled: win.gesturesOn
            z: 80
            anchors.bottom: parent.bottom
            width: parent.width
            height: 18
            property real y0: 0
            property double t0: 0
            onPressed: function (e) { y0 = e.y; t0 = Date.now(); }
            onReleased: function (e) {
                var dy = y0 - e.y;
                if (dy > 200 || (dy > 60 && Date.now() - t0 > 650)) win.openSwitcher();
                else if (dy > 50) { if (Sys.switcher) Sys.switcher = false; else win.goHome(); }
            }
        }
        // left: swipe right → back
        MouseArea {
            enabled: win.gesturesOn && !win.onHome
            z: 80
            anchors.left: parent.left
            y: bar.height
            width: 14
            height: parent.height - bar.height - 20
            property real x0: 0
            onPressed: function (e) { x0 = e.x; }
            onReleased: function (e) { if (e.x - x0 > 60) win.goBack(); }
        }

        NightClock { anchors.fill: parent; z: 90; visible: Sys.night && !Sys.locked }
        Loader { anchors.fill: parent; z: 97; active: Sys.assistant; sourceComponent: Component { Jarvis { } } }
        LockScreen { anchors.fill: parent; z: 95; visible: Sys.locked && !win.firstRun }
        Loader {
            anchors.fill: parent
            z: 98
            active: win.firstRun
            source: "screens/Onboarding.qml"
        }
    }

    Keyboard {
        id: kb
        target: win.activeFocusItem
        anchors.left: parent.left
        anchors.right: parent.right
        anchors.bottom: parent.bottom
        z: 100
    }

    // Leaving a screen closes the keyboard.
    function dropFocus() { if (win.activeFocusItem && win.activeFocusItem.hasOwnProperty("cursorPosition")) root.forceActiveFocus(); }
    Connections {
        target: Sys
        function onAppChanged() { win.dropFocus(); }
        function onNightChanged() { win.dropFocus(); }
        function onLockedChanged() { win.dropFocus(); }
        function onShadeChanged() { win.dropFocus(); }
        function onSwitcherChanged() { win.dropFocus(); }
    }
    Connections {
        target: Store
        function onTokenChanged() { if (Store.token) { Sys.unlock(); Sys.open("work"); } }
    }

    function findJarvis(it) {
        if (!it) return null;
        if (it.hasOwnProperty("briefing")) return it;
        for (var i = 0; i < it.children.length; i++) { var r = findJarvis(it.children[i]); if (r) return r; }
        return null;
    }
    function findField(it) {
        if (!it || !it.visible) return null;
        if (it.hasOwnProperty("cursorPosition") && !it.readOnly) return it;
        for (var i = 0; i < it.children.length; i++) { var r = findField(it.children[i]); if (r) return r; }
        return null;
    }

    // Headless tests: ORBIT_SHOTS="route,…" grabs each step (see run.sh).
    Timer {
        id: shots
        property var routes: Native.env("ORBIT_SHOTS") ? Native.env("ORBIT_SHOTS").split(",") : []
        property int i: -1
        interval: Number(Native.env("ORBIT_SHOT_DELAY") || 1500)
        running: routes.length > 0
        repeat: true
        onTriggered: {
            if (i >= 0) Native.grab(win, Native.env("ORBIT_SHOT_DIR") + "/" + (i < 10 ? "0" : "") + i + "-" + routes[i].replace(/[^a-z0-9]+/gi, "_") + ".png");
            i++;
            if (i >= routes.length) { Native.quit(); return; }
            var r = routes[i];
            if (r.indexOf("!ask:") === 0) Store.ask(r.slice(5));
            else if (r.indexOf("!theme:") === 0) Store.setTheme(r.slice(7));
            else if (r.indexOf("!app:") === 0) Sys.open(r.slice(5));
            else if (r.indexOf("!scene:") === 0) Sys.setScene(r.slice(7));
            else if (r === "!home") Sys.home();
            else if (r === "!lock") Sys.lock();
            else if (r.indexOf("!key:") === 0) Sys.hardKey(r.slice(5));
            else if (r === "!jarvis") Sys.assistant = true;
            else if (r.indexOf("!say:") === 0) { var j = findJarvis(root); if (j) j.ask(r.slice(5)); }
            else if (r === "!unlock") Sys.unlock();
            else if (r === "!shade") Sys.shade = true;
            else if (r.indexOf("!typ:") === 0) Native.commitText(r.slice(5));
            else if (r === "!kb") { var f = findField(root); if (f) f.forceActiveFocus(); }
            else if (r === "!switcher") { Sys.shade = false; win.openSwitcher(); }
            else { Sys.open("work"); Store.go(r); }
        }
    }
}
