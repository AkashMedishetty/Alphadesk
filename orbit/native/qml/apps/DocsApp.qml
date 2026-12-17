import QtQuick
import Orbit
import "../js/docs.js" as D

// Documents: a calm, offline reader for PDF, spreadsheets, Word documents, presentations and
// text — with light editing for sheets and text (docs/OFFICE.md). The library is home; a file
// opens in its viewer; Back steps out of inner views, then back to the library.
Item {
    id: app
    clip: true
    property string view: "library"          // library | pdf | sheet | doc | slides | text
    property var file: null                  // { path, kind, name }
    property var recent: Store.parse(Native.load("docs.recent")) || []

    function remember(path, kind) {
        var r = recent.filter(function (x) { return x.path !== path; });
        r.unshift({ path: path, kind: kind, name: D.fileName(path), at: Date.now() });
        recent = r.slice(0, 24);
        Native.save("docs.recent", JSON.stringify(recent));
    }
    function forget(path) {
        recent = recent.filter(function (x) { return x.path !== path; });
        Native.save("docs.recent", JSON.stringify(recent));
    }
    function openPath(path, kind) {
        var k = kind || Files.kindOf(path);
        if (D.KINDS.indexOf(k) < 0) { Store.toast("info", "Documents cannot open this file."); return; }
        if (!Docs.exists(path)) { Store.toast("info", "That file is no longer there."); forget(path); return; }
        view = "library";   // a fresh viewer, also when one of the same kind is open
        file = { path: path, kind: k, name: D.fileName(path) };
        remember(path, k);
        view = k;
    }
    function closeFile() { view = "library"; file = null; }
    function back() {
        if (view !== "library") {
            if (viewer.item && viewer.item.back && viewer.item.back()) return true;
            closeFile();
            return true;
        }
        return library.back();
    }
    function takeArgs() {
        var a = Sys.appArgs.docs;
        if (a && a.path) { Sys.setArgs("docs", null); openPath(a.path, a.kind); }
    }
    Component.onCompleted: takeArgs()
    Connections { target: Sys; function onAppArgsChanged() { app.takeArgs(); } }

    DocsLibrary {
        id: library
        anchors.fill: parent
        visible: app.view === "library"
        recent: app.recent
        onOpen: function (path, kind) { app.openPath(path, kind); }
        onForget: function (path) { app.forget(path); }
    }

    Component { id: pdfView; DocsPdf { } }
    Component { id: sheetView; DocsSheet { } }
    Component { id: docView; DocsWord { } }
    Component { id: slidesView; DocsSlides { } }
    Component { id: textView; DocsText { } }

    Loader {
        id: viewer
        anchors.fill: parent
        active: app.view !== "library" && app.file !== null
        sourceComponent: ({ pdf: pdfView, sheet: sheetView, doc: docView, slides: slidesView, text: textView })[app.view] || null
        onLoaded: { item.file = app.file; item.closed.connect(app.closeFile); if (testCmd) testTimer.restart(); }
    }
    // Headless screen tests: ORBIT_DOCS_TEST="present", "sorter", "thumbs", "find:shuttle",
    // "cell:3,2", "zoom:2", "dark" … is handed to the viewer's test() after it opens.
    readonly property string testCmd: Native.env("ORBIT_DOCS_TEST")
    Timer { id: testTimer; interval: 700; onTriggered: if (viewer.item && viewer.item.test) viewer.item.test(app.testCmd) }
}
