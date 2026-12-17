pragma Singleton
import QtQuick
import Orbit
import "js/media.js" as M

// Media: the music that keeps playing when the Music app is closed (queue, shuffle, repeat), the
// media libraries (Pictures, Music, Videos, Downloads, DCIM and USB drives under /media), and a
// background probe that reads tags, durations, album art and video thumbnails with ffprobe/ffmpeg
// when they are installed (cached in ~/.cache/orbit-media). Home's mini player, the control
// centre and the lock screen read playback from here.
QtObject {
    id: m

    // ─────────────── the player (media/MediaEngine.qml; null without Qt Multimedia) ───────────────
    property var engine: null
    readonly property bool available: engine !== null
    readonly property bool playing: !!engine && engine.isPlaying
    readonly property real position: engine ? engine.position : 0
    readonly property real duration: engine ? Math.max(engine.duration, 0) : 0
    readonly property real progress: duration > 0 ? Math.min(1, position / duration) : 0

    // ─────────────── queue ───────────────
    property var queue: []                // paths, in library order
    property var order: []                // indices into queue, in playing order (shuffled or not)
    property int at: -1                   // index into order
    property bool shuffle: Native.load("media.shuffle") === "1"
    property string repeat: Native.load("media.repeat") || "off"   // off | all | one
    readonly property string current: at >= 0 && at < order.length ? queue[order[at]] : ""
    readonly property bool active: current !== ""
    readonly property var upNext: order.slice(at + 1).map(function (i) { return m.queue[i]; })

    // what is playing: the player's tags, then the probe's, then the file name
    readonly property var nowInfo: {
        var p = current;
        if (!p) return { title: "", artist: "", album: "", art: "" };
        var t = info(p);
        if (engine && engine.source.toString() === Files.url(p)) {
            return { title: engine.metaTitle || t.title, artist: engine.metaArtist || t.artist, album: engine.metaAlbum || t.album, art: t.art };
        }
        return t;
    }

    /** Play `paths` starting at `index` (shuffled when shuffle is on, the chosen track first). */
    function play(paths, index) {
        if (!paths || !paths.length) return;
        queue = paths.slice();
        _order(index || 0);
        _load(true);
    }
    function playShuffled(paths) {
        shuffle = true;
        Native.save("media.shuffle", "1");
        play(paths, Math.floor(Math.random() * paths.length));
    }
    function toggle() {
        if (!engine || !active) return;
        if (engine.isPlaying) engine.pause();
        else {
            if (engine.ended) engine.position = 0;
            engine.play();
        }
    }
    function pause() { if (engine && engine.isPlaying) engine.pause(); }
    function resume() { if (engine && active && !engine.isPlaying) engine.play(); }
    function next(auto) {
        if (!active) return;
        if (auto && repeat === "one") { engine.position = 0; engine.play(); return; }
        if (at + 1 < order.length) { at++; _load(true); return; }
        if (repeat === "all" || !auto) {
            if (shuffle) _order(order[0], true);
            at = 0;
            _load(repeat === "all" || engine.isPlaying);
            return;
        }
        engine.stop();     // the end of the queue: stay on the last track, stopped
    }
    function prev() {
        if (!active) return;
        if (position > 3000 || at === 0) { engine.position = 0; return; }
        at--;
        _load(true);
    }
    function jump(k) { if (k >= 0 && k < order.length) { at = k; _load(true); } }
    /** Remove an upcoming track (k: index into order, after `at`). */
    function removeAt(k) {
        if (k <= at || k >= order.length) return;
        var o = order.slice(); o.splice(k, 1); order = o;
    }
    function seek(ms) { if (engine) engine.position = Math.max(0, Math.min(duration, ms)); }
    function stop() {
        if (engine) { engine.stop(); engine.source = ""; }
        queue = []; order = []; at = -1;
    }
    function setShuffle(on) {
        shuffle = on;
        Native.save("media.shuffle", on ? "1" : "");
        if (active) { var cur = order[at]; _order(cur); }
    }
    function cycleRepeat() {
        repeat = repeat === "off" ? "all" : repeat === "all" ? "one" : "off";
        Native.save("media.repeat", repeat);
    }

    function _order(first, reshuffleAll) {
        var n = queue.length, o = [];
        for (var i = 0; i < n; i++) o.push(i);
        if (shuffle) {
            for (var j = n - 1; j > 0; j--) { var r = Math.floor(Math.random() * (j + 1)); var t = o[j]; o[j] = o[r]; o[r] = t; }
            if (!reshuffleAll) { o.splice(o.indexOf(first), 1); o.unshift(first); }
            order = o;
            at = 0;
        } else {
            order = o;
            at = Math.max(0, Math.min(n - 1, first));
        }
    }
    function _load(autoplay) {
        if (!engine || !current) return;
        engine.source = Files.url(current);
        if (autoplay) engine.play();
    }
    property var _ends: Connections {
        target: m.engine
        function onMediaStatusChanged() { if (m.engine.ended) m.next(true); }
        function onErrorOccurred(err, msg) {
            Store.toast("warn", "Could not play " + M.prettyName(m.current) + ".");
            if (m.at + 1 < m.order.length) Qt.callLater(function () { m.next(false); });
        }
        function onMetaTitleChanged() { m._learn(); }
    }
    // tags the player found are kept for the library lists
    function _learn() {
        var p = current;
        if (!p || !engine) return;
        var t = _tags[p] || {};
        if (t.title || !engine.metaTitle) return;
        _tags[p] = Object.assign({}, t, { title: engine.metaTitle, artist: engine.metaArtist, album: engine.metaAlbum });
        _publish();
    }

    // ─────────────── libraries ───────────────
    property var images: []
    property var audio: []
    property var video: []
    property double _scannedAt: 0
    /** Rescan the folders for one kind ("image" | "audio" | "video"); `force` skips the 20 s throttle. */
    function scan(kind, force) {
        var key = "_t_" + kind;
        if (!force && m[key] && Date.now() - m[key] < 20000) return;
        m[key] = Date.now();
        if (kind === "image") images = M.collect(Files, ["Pictures", "Downloads", "DCIM"], "image", 3000);
        else if (kind === "audio") { audio = M.collect(Files, ["Music", "Downloads"], "audio", 3000); want(audio, "audio"); }
        else if (kind === "video") { video = M.collect(Files, ["Videos", "Downloads", "DCIM"], "video", 1000); want(video, "video"); }
    }
    property double _t_image: 0
    property double _t_audio: 0
    property double _t_video: 0
    function forget(path) {
        images = images.filter(function (f) { return f.path !== path; });
        audio = audio.filter(function (f) { return f.path !== path; });
        video = video.filter(function (f) { return f.path !== path; });
    }

    // ─────────────── tags, durations, art, thumbnails ───────────────
    // _tags[path] = { mod, title, artist, album, track, dur (ms), w, h, art (file url) }
    property var _tags: Store.parse(Native.load("media.tags")) || ({})
    property int tagsRev: 0
    readonly property string cacheDir: Files.home + "/.cache/orbit-media"
    property bool probeTools: true      // false once ffprobe turned out to be missing

    function tag(path) { void tagsRev; return _tags[path] || null; }
    /** Display info for an audio file: tags when known, else the file and folder names. */
    function info(path) {
        var t = tag(path) || {};
        var folderAlbum = M.folderName(path);
        if (["Music", "Downloads", "media"].indexOf(folderAlbum) >= 0 || path.split("/").length <= 4) folderAlbum = "";
        return {
            title: t.title || M.prettyName(path),
            artist: t.artist || "Unknown artist",
            album: t.album || folderAlbum || "Unknown album",
            track: t.track || 0,
            dur: t.dur || 0,
            art: t.art || "",
            w: t.w || 0, h: t.h || 0
        };
    }

    property var _queueProbe: []
    property string _probing: ""
    property string _buf: ""
    property var _proc: ShellProcess {
        onOutput: function (text) { m._buf += text; }
        onFinished: m._probed()
    }
    property var _saveTimer: Timer { interval: 1500; onTriggered: Native.save("media.tags", JSON.stringify(m._tags)) }
    property var _pubTimer: Timer { interval: 400; onTriggered: m.tagsRev++ }
    function _publish() { if (!_pubTimer.running) _pubTimer.start(); _saveTimer.restart(); }

    /** Queue files whose tags / thumbnails are not known yet (or changed since). */
    function want(files, kind) {
        if (!probeTools) return;
        var q = _queueProbe.slice();
        for (var i = 0; i < files.length; i++) {
            var f = files[i], t = _tags[f.path];
            if (t && t.mod === f.modified) continue;
            if (q.some(function (x) { return x.path === f.path; }) || f.path === _probing) continue;
            q.push({ path: f.path, kind: kind, mod: f.modified });
        }
        _queueProbe = q;
        _kick();
    }
    function _kick() {
        if (_proc.running || _probing || !_queueProbe.length) return;
        var job = _queueProbe[0];
        _queueProbe = _queueProbe.slice(1);
        _probing = job.path;
        _job = job;
        _buf = "";
        var p = M.shq(job.path), out = M.shq(cacheDir + "/" + M.hash(job.path + job.mod) + ".jpg");
        var cmd = "mkdir -p " + M.shq(cacheDir) + "; ffprobe -v quiet -of json -show_format -show_streams " + p + "; echo @@SPLIT; ";
        if (job.kind === "audio")
            cmd += "ffmpeg -nostdin -v quiet -y -i " + p + " -an -frames:v 1 -vf 'scale=400:400:force_original_aspect_ratio=increase,crop=400:400' " + out + " && test -s " + out + " && echo @@ART";
        else
            cmd += "ffmpeg -nostdin -v quiet -y -ss 1 -i " + p + " -an -frames:v 1 -vf 'scale=480:-2' " + out + "; test -s " + out + " || ffmpeg -nostdin -v quiet -y -i " + p + " -an -frames:v 1 -vf 'scale=480:-2' " + out + "; test -s " + out + " && echo @@ART";
        _proc.run(cmd);
    }
    property var _job: null
    function _probed() {
        var job = _job, buf = _buf;
        _probing = "";
        _job = null;
        if (!job) return;
        var parts = buf.split("@@SPLIT");
        var t = { mod: job.mod };
        try {
            var j = JSON.parse(parts[0]);
            var fmt = j.format || {}, tags = {};
            var addTags = function (o) { if (o) for (var k in o) { var lk = k.toLowerCase(); if (!tags[lk]) tags[lk] = o[k]; } };
            addTags(fmt.tags);
            (j.streams || []).forEach(function (s) {
                if (s.codec_type === "audio") addTags(s.tags);
                if (s.codec_type === "video" && !(s.disposition && s.disposition.attached_pic) && s.width) { t.w = s.width; t.h = s.height; }
            });
            if (tags.title) t.title = tags.title;
            if (tags.artist || tags.album_artist) t.artist = tags.artist || tags.album_artist;
            if (tags.album) t.album = tags.album;
            if (tags.track) t.track = parseInt(tags.track) || 0;
            if (fmt.duration) t.dur = Math.round(Number(fmt.duration) * 1000);
        } catch (e) {
            if (/ffprobe: (command )?not found|No such file/.test(buf)) { probeTools = false; _queueProbe = []; return; }
        }
        if (parts.length > 1 && parts[1].indexOf("@@ART") >= 0)
            t.art = Files.url(cacheDir + "/" + M.hash(job.path + job.mod) + ".jpg");
        _tags[job.path] = t;
        _publish();
        _kick();
    }

    Component.onCompleted: {
        var c = Qt.createComponent("media/MediaEngine.qml");
        if (c.status === Component.Ready) engine = c.createObject(m);
        else console.warn("Media: no Qt Multimedia, playback off:", c.errorString());
    }
}
