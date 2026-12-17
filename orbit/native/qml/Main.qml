import QtQuick
import QtQuick.Window
import Orbit

// Orbit OS: status bar, home, apps, lock screen, shade, switcher, night clock, edge gestures,
// keyboard and toasts. Apps live in apps/; the work app is apps/WorkApp.qml.
Window {
    id: win
    width: Number(Native.env("ORBIT_TEST_WIDTH") || 960)
    height: Number(Native.env("ORBIT_TEST_HEIGHT") || 600)
    visible: true
    color: Theme.bg
    title: "Orbit"
    visibility: Native.env("ORBIT_WINDOWED") === "1" ? Window.Windowed : Window.FullScreen

    // In-app rotation. On the tablet sway leaves the (natively portrait) panel unrotated so frames go
    // straight to the display; Orbit turns its own content when the wanted orientation differs from
    // the window's shape (rotating in the compositor halved the frame rate). Chromium windows still
    // use sway's rotation (orbit-device switches it with the workspace).
    readonly property bool windowPortrait: height > width
    readonly property bool wantPortrait: Sys.orientation === "portrait" || Sys.orientation === "portrait-flipped"
    readonly property bool turned: windowPortrait !== wantPortrait
    // wl_output transform 90 = content turned 90° counter-clockwise (QML: -90)
    readonly property int turnAngle: Sys.orientation === "landscape-flipped" || Sys.orientation === "portrait-flipped" ? 90 : -90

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
        var l = Sys.focusedApp ? appLoader(Sys.focusedApp) : null;
        if (l && l.item && l.item.back && l.item.back()) return;
        if (Sys.app) goHome();
    }

    Item {
        id: rotor
        anchors.centerIn: parent
        width: win.turned ? win.height : win.width
        height: win.turned ? win.width : win.height
        rotation: win.turned ? win.turnAngle : (win.windowPortrait && Sys.orientation === "portrait-flipped" ? 180 : 0)
        onWidthChanged: Sys.portrait = height > width
        onHeightChanged: Sys.portrait = height > width
        Component.onCompleted: Sys.portrait = height > width

    Item {
        id: root
        anchors.left: parent.left
        anchors.right: parent.right
        anchors.top: parent.top
        anchors.bottom: parent.bottom
        anchors.bottomMargin: kb.reserve

        Wallpaper { anchors.fill: parent }

        Home {
            opacity: assistant.covering ? 0 : 1
            anchors.top: bar.bottom
            anchors.bottom: parent.bottom
            width: parent.width
            visible: win.onHome
        }

        // Running apps (kept alive); the one on screen is visible.
        Item {
            id: host
            opacity: assistant.covering ? 0 : 1
            anchors.top: bar.bottom
            anchors.bottom: parent.bottom
            width: parent.width
            // split view: pane a = Sys.app, pane b = Sys.splitApp, separated by the divider
            readonly property bool split: Sys.splitApp !== "" && Sys.app !== ""
            readonly property bool vertical: Sys.portrait
            readonly property real gap: 12
            readonly property real cut: (vertical ? height : width) * Sys.splitRatio
            Repeater {
                model: Sys.running
                Loader {
                    id: ld
                    required property string modelData
                    readonly property string appId: modelData
                    readonly property var app: Sys.appById(modelData)
                    readonly property bool paneA: Sys.app === appId
                    readonly property bool paneB: host.split && Sys.splitApp === appId
                    x: paneB && !host.vertical ? host.cut + host.gap / 2 : 0
                    y: paneB && host.vertical ? host.cut + host.gap / 2 : 0
                    // hidden apps keep their last size: a keyboard or rotation doesn't re-lay out every app
                    readonly property real wantW: !host.split || host.vertical ? host.width : (paneA ? host.cut - host.gap / 2 : host.width - host.cut - host.gap / 2)
                    readonly property real wantH: !host.split || !host.vertical ? host.height : (paneA ? host.cut - host.gap / 2 : host.height - host.cut - host.gap / 2)
                    Binding on width { value: ld.wantW; when: ld.visible; restoreMode: Binding.RestoreNone }
                    Binding on height { value: ld.wantH; when: ld.visible; restoreMode: Binding.RestoreNone }
                    Component.onCompleted: { width = wantW; height = wantH; }
                    visible: paneA || paneB
                    clip: host.split
                    asynchronous: Native.env("ORBIT_ASYNC_APPS") === "1"   // measured: async incubation made frames 4x worse
                    source: app && app.kind === "qml" ? app.file : (app && app.qml ? "file://" + app.qml : "")
                    onVisibleChanged: if (visible) openAnim.restart()
                    Rectangle { anchors.fill: parent; color: Theme.bg; z: -1; radius: host.split ? Theme.r : 0 }
                    NumberAnimation { id: openAnim; target: ld; property: "opacity"; from: 0.4; to: 1; duration: Theme.med; easing.type: Easing.OutQuint }
                    // tapping a pane focuses it (keyboard, back gesture, the focus dot)
                    TapHandler { gesturePolicy: TapHandler.DragThreshold; grabPermissions: PointerHandler.TakeOverForbidden; onPressedChanged: if (pressed && host.split) Sys.focusPane = ld.paneB ? "b" : "a" }
                }
            }
            // the divider: a capsule with a dot; drag it, it snaps to ⅓ · ½ · ⅔; drag to an edge to close
            Item {
                id: divider
                visible: host.split
                readonly property real pos: host.cut
                x: host.vertical ? 0 : pos - width / 2
                y: host.vertical ? pos - height / 2 : 0
                width: host.vertical ? host.width : 36
                height: host.vertical ? 36 : host.height
                z: 5
                Rectangle {
                    anchors.centerIn: parent
                    width: host.vertical ? 64 : 6
                    height: host.vertical ? 6 : 64
                    radius: 3
                    color: dragDiv.pressed ? Theme.accent : Theme.strong
                    Behavior on color { ColorAnimation { duration: Theme.fast } }
                }
                MouseArea {
                    id: dragDiv
                    anchors.fill: parent
                    preventStealing: true
                    onPositionChanged: function (e) {
                        var p = host.vertical ? mapToItem(host, e.x, e.y).y / host.height : mapToItem(host, e.x, e.y).x / host.width;
                        Sys.splitRatio = Math.max(0.12, Math.min(0.88, p));
                    }
                    onReleased: {
                        var r = Sys.splitRatio;
                        if (r < 0.2) { Sys.closeSplit("b"); return; }
                        if (r > 0.8) { Sys.closeSplit("a"); return; }
                        var snaps = [1 / 3, 0.5, 2 / 3], best = snaps[0];
                        snaps.forEach(function (sn) { if (Math.abs(sn - r) < Math.abs(best - r)) best = sn; });
                        snapAnim.to = best;
                        snapAnim.restart();
                    }
                }
                NumberAnimation { id: snapAnim; target: Sys; property: "splitRatio"; duration: Theme.slow; easing.type: Easing.OutBack }
            }
            // which pane has focus: a small blue dot at its top edge
            Rectangle {
                visible: host.split
                z: 6
                width: 8; height: 8; radius: 4
                color: Theme.accent
                readonly property bool b: Sys.focusPane === "b"
                x: host.vertical ? host.width / 2 - 4 : (b ? host.cut + (host.width - host.cut) / 2 : host.cut / 2) - 4
                y: host.vertical ? (b ? host.cut + host.gap / 2 + 4 : 4) : 4
                Behavior on x { NumberAnimation { duration: Theme.med; easing.type: Easing.OutBack } }
                Behavior on y { NumberAnimation { duration: Theme.med; easing.type: Easing.OutBack } }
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
            color: Theme.text
            opacity: 0.28
            z: 30
        }

        // music playing: the mini player sits above the dock on Home
        MiniPlayer {
            visible: Media.active && win.onHome && !Sys.locked
            anchors.horizontalCenter: parent.horizontalCenter
            anchors.bottom: parent.bottom
            anchors.bottomMargin: 18 + 72 + 12
            width: Math.min(460, parent.width - 48)
            z: 20
        }

        Toasts { anchors.fill: parent; z: 60 }
        VolumeOsd { z: 99; anchors.right: parent.right; anchors.rightMargin: 18; anchors.verticalCenter: parent.verticalCenter }
        // Screen off: black (the panel itself is powered down by orbit-device)
        Rectangle { anchors.fill: parent; z: 120; color: "black"; visible: Sys.screenOff }

        Shade { anchors.fill: parent; z: 70 }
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
        Assistant { id: assistant; anchors.fill: parent; z: 97 }
        LockScreen { anchors.fill: parent; z: 95; visible: Sys.locked && !win.firstRun }
        // Orbit Drop: a nearby device asking to send, wherever you are (apps/drop, shell/DropPrompt)
        DropPrompt { anchors.fill: parent; z: 96; enabled: !win.firstRun }
        Loader { anchors.fill: parent; z: 200; active: Native.env("ORBIT_BRANDTEST") === "1"; source: "BrandTest.qml" }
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
        anchors.fill: parent
        z: 100
    }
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
        if (it.hasOwnProperty("briefing") && it.visible) return it;
        for (var i = 0; i < it.children.length; i++) { var r = findJarvis(it.children[i]); if (r) return r; }
        return null;
    }
    function findField(it) {
        if (!it || !it.visible) return null;
        if (it.hasOwnProperty("cursorPosition") && !it.readOnly) return it;
        for (var i = 0; i < it.children.length; i++) { var r = findField(it.children[i]); if (r) return r; }
        return null;
    }

    // Warm-up: a few seconds after start, build each app once in the background (asynchronously,
    // invisible) and drop it again, so first opens don't stall on compiling and image decoding.
    property int warmIndex: 0
    Timer {
        id: warmTimer
        interval: 6000
        running: !win.firstRun && Native.env("ORBIT_NO_WARM") !== "1"
        onTriggered: win.warmNext()
    }
    function warmNext() {
        var list = Sys.apps.filter(function (a) { return a.kind === "qml"; });
        if (warmIndex >= list.length) { warmer.source = ""; return; }
        // only while nobody is touching the tablet (measured: warming during use drops frames)
        if (Date.now() - Native.lastInput < 4000) { warmTimer.interval = 2000; warmTimer.restart(); return; }
        warmer.source = list[warmIndex++].file;
    }
    Loader {
        id: warmer
        visible: false
        asynchronous: true
        width: win.width
        height: win.height
        onStatusChanged: if (status === Loader.Ready || status === Loader.Error) { source = ""; Qt.callLater(function () { warmTimer.interval = 400; warmTimer.restart(); }); }
    }

    // Frame-time recorder (ORBIT_PERF=1): per scripted step, frames drawn, frames over 20 ms and the
    // worst frame; saved to <state>/perf.json when the shot runner quits.
    readonly property bool perfOn: Native.env("ORBIT_PERF") === "1"
    property double perfLast: 0
    property var perfStep: ({ name: "start", frames: 0, slow: 0, worst: 0 })
    property var perfAll: []
    onFrameSwapped: {
        if (!perfOn) return;
        var t = Date.now();
        if (perfLast > 0) {
            var dt = t - perfLast;
            if (dt < 400) {           // ignore idle gaps between animations
                perfStep.frames++;
                if (dt > 20) perfStep.slow++;
                if (dt > perfStep.worst) perfStep.worst = dt;
            }
        }
        perfLast = t;
    }
    function perfNext(name) {
        if (!perfOn) return;
        perfAll.push(perfStep);
        perfStep = { name: name, frames: 0, slow: 0, worst: 0 };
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
            if (i >= 0 && Native.env("ORBIT_SHOT_DIR")) Native.grab(win, Native.env("ORBIT_SHOT_DIR") + "/" + (i < 10 ? "0" : "") + i + "-" + routes[i].replace(/[^a-z0-9]+/gi, "_") + ".png");
            i++;
            if (i >= routes.length) {
                if (perfOn) { perfNext("end"); Native.save("perf", JSON.stringify(perfAll)); }
                Native.quit();
                return;
            }
            var r = routes[i];
            perfNext(r);
            if (r.indexOf("!ask:") === 0) Store.ask(r.slice(5));
            else if (r.indexOf("!theme:") === 0) Store.setTheme(r.slice(7));
            else if (r.indexOf("!app:") === 0) Sys.open(r.slice(5));
            else if (r.indexOf("!open:") === 0) Sys.openFile(r.slice(6));
            else if (r.indexOf("!split:") === 0) Sys.openSplit(r.slice(7));
            else if (r.indexOf("!args:") === 0) { // !args:<app>:key=value;key=value (values URI-encoded)
                var spec = r.slice(6), cut = spec.indexOf(":"), args = {};
                spec.slice(cut + 1).split(";").forEach(function (kv) { var e = kv.indexOf("="); if (e > 0) args[kv.slice(0, e)] = decodeURIComponent(kv.slice(e + 1)); });
                Sys.setArgs(spec.slice(0, cut), args);
            }
            else if (r.indexOf("!kbmode:") === 0) kb.setMode(r.slice(8));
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
