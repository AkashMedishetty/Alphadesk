import QtQuick
import QtQuick.Layouts
import QtQuick.Window
import QtMultimedia
import Orbit
import "../js/media.js" as M

// The Videos player (Qt Multimedia): ink-black stage, flat chrome that hides itself, a
// line-and-dot seek bar, ±10 s, fit / fill, full screen (over the status bar), and a hand-off
// to mpv for large files. Loaded by apps/VideosApp.qml.
Item {
    id: vs
    property string path: ""
    property bool full: false
    property bool fill: Native.load("videos.fill") === "1"
    signal closed()
    signal toMpv(string path)
    readonly property bool playing: player.playbackState === MediaPlayer.PlayingState
    readonly property bool ended: player.mediaStatus === MediaPlayer.EndOfMedia
    readonly property bool loading: player.mediaStatus === MediaPlayer.LoadingMedia || player.mediaStatus === MediaPlayer.BufferingMedia

    function close() { player.stop(); full = false; Sys.keepAwake = false; closed(); }
    function toggle() { if (playing) player.pause(); else { if (ended) player.position = 0; player.play(); } chrome.show(); }
    function skip(ms) { player.position = Math.max(0, Math.min(player.duration, player.position + ms)); chrome.show(); }

    onPathChanged: if (path) { Media.pause(); player.source = Files.url(path); player.play(); chrome.show(); }
    onPlayingChanged: Sys.keepAwake = playing
    onVisibleChanged: if (!visible && playing) player.pause()
    Component.onDestruction: Sys.keepAwake = false
    Connections { target: Sys; function onLockedChanged() { if (Sys.locked) { vs.full = false; player.pause(); } } }

    MediaPlayer {
        id: player
        audioOutput: AudioOutput { }
        videoOutput: out
    }

    Rectangle {
        id: stage
        parent: vs.full ? vs.Window.contentItem : vs
        anchors.fill: parent
        z: 150
        color: Theme.ink
        clip: true

        VideoOutput {
            id: out
            anchors.fill: parent
            fillMode: vs.fill ? VideoOutput.PreserveAspectCrop : VideoOutput.PreserveAspectFit
        }
        DotLoader { anchors.centerIn: parent; visible: vs.loading; color: Theme.warm }
        Column {
            anchors.centerIn: parent
            width: Math.min(420, parent.width - 48)
            visible: player.error !== MediaPlayer.NoError
            spacing: Theme.s4
            Txt { width: parent.width; horizontalAlignment: Text.AlignHCenter; color: Theme.warm; text: "This video does not play here. mpv plays more formats, with the hardware decoder." }
            MediaBtn { anchors.horizontalCenter: parent.horizontalCenter; kind: "inkSolid"; icon: "bolt"; text: "Play in mpv"; onClicked: vs.toMpv(vs.path) }
        }

        TapHandler {
            onTapped: function (pt) {
                if (tapCount === 2) { one.stop(); vs.skip(pt.position.x < stage.width / 2 ? -10000 : 10000); }
                else one.restart();
            }
        }
        Timer { id: one; interval: 250; onTriggered: chrome.toggle() }

        Item {
            id: chrome
            anchors.fill: parent
            property bool shown: true
            opacity: shown ? 1 : 0
            visible: opacity > 0
            Behavior on opacity { NumberAnimation { duration: Theme.med; easing.type: Theme.easeOut } }
            function show() { shown = true; hideT.restart(); }
            function toggle() { shown = !shown; if (shown) hideT.restart(); }
            Timer { id: hideT; interval: 3500; onTriggered: if (vs.playing) chrome.shown = false }
            readonly property bool narrow: stage.width < 560

            // top: back, title, fit / fill, mpv
            Rectangle {
                width: parent.width
                height: 64
                color: Theme.ink
                RowLayout {
                    anchors.fill: parent
                    anchors.leftMargin: Theme.s3
                    anchors.rightMargin: Theme.s3
                    spacing: Theme.s2
                    MediaBtn { kind: "ink"; icon: "back"; onClicked: vs.close() }
                    Txt { Layout.fillWidth: true; text: M.prettyName(vs.path); lines: 1; color: Theme.warm; font.weight: Font.Medium }
                    MediaBtn { kind: "ink"; icon: vs.fill ? "fit" : "fill"; text: chrome.narrow ? "" : (vs.fill ? "Fit" : "Fill"); onClicked: { vs.fill = !vs.fill; Native.save("videos.fill", vs.fill ? "1" : ""); chrome.show(); } }
                    MediaBtn { kind: "ink"; icon: "bolt"; text: chrome.narrow ? "" : "mpv"; onClicked: { player.pause(); vs.toMpv(vs.path); } }
                }
            }
            // middle: −10 s, play / pause, +10 s
            Row {
                anchors.centerIn: parent
                spacing: chrome.narrow ? Theme.s4 : Theme.s8
                MediaBtn { kind: "ink"; icon: "back10"; text: "10"; anchors.verticalCenter: parent.verticalCenter; onClicked: vs.skip(-10000) }
                MediaBtn { kind: "inkSolid"; big: true; implicitWidth: 96; icon: vs.playing ? "pause" : "play"; anchors.verticalCenter: parent.verticalCenter; onClicked: vs.toggle() }
                MediaBtn { kind: "ink"; icon: "fwd10"; text: "10"; anchors.verticalCenter: parent.verticalCenter; onClicked: vs.skip(10000) }
            }
            // bottom: time, the seek line, full screen
            Rectangle {
                anchors.bottom: parent.bottom
                width: parent.width
                height: 64
                color: Theme.ink
                RowLayout {
                    anchors.fill: parent
                    anchors.leftMargin: Theme.s4
                    anchors.rightMargin: Theme.s3
                    spacing: Theme.s3
                    MonoLabel { text: M.dur(player.position); color: Theme.warm; Layout.preferredWidth: 48 }
                    LineSlider {
                        id: seek
                        Layout.fillWidth: true
                        fill: Theme.warm
                        enabled: player.seekable && player.duration > 0
                        property bool holding: false
                        onMoved: function (v) { holding = true; hold.restart(); player.position = v * player.duration; chrome.show(); }
                        Binding on value { when: !seek.holding; value: player.duration > 0 ? player.position / player.duration : 0 }
                        Timer { id: hold; interval: 400; onTriggered: seek.holding = false }
                    }
                    MonoLabel { text: M.dur(player.duration); color: Theme.warm; opacity: 0.6; Layout.preferredWidth: 48; horizontalAlignment: Text.AlignRight }
                    MediaBtn { kind: "ink"; icon: vs.full ? "exitfull" : "fullscreen"; onClicked: { vs.full = !vs.full; chrome.show(); } }
                }
            }
        }
    }
}
