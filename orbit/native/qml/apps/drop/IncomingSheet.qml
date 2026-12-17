import QtQuick
import QtQuick.Layouts
import Orbit
import "../../js/drop.js" as F

// "Akash's MacBook wants to send you 3 files · 12 MB" → Decline / Accept. Shown by the Drop app
// and, when Drop is not on screen, by the shell (DropPrompt). Closing it (tap outside, Back)
// only hides it: the sender keeps waiting until Decline, Accept or its 2-minute limit.
Sheet {
    id: is
    property var req: null
    property var client: null
    property bool remember: false
    property bool busy: false
    readonly property bool isText: !!(req && req.text !== null && req.text !== undefined)
    readonly property bool noRoom: !!(req && req.freeBytes !== null && req.freeBytes !== undefined && req.totalSize > req.freeBytes)
    // the state is re-read on every change: reset the tick only for a new request
    property string _rid: ""
    onReqChanged: {
        var id = req ? req.id : "";
        if (id === _rid) return;
        _rid = id;
        remember = req ? !!req.known : false;
        busy = false;
    }

    header: Component {
        Row {
            spacing: 14
            Rectangle {
                width: 48; height: 48; radius: 24
                color: Theme.strongSoft
                Icon { anchors.centerIn: parent; name: F.peerIcon(is.req ? is.req.from : null); size: 22; color: Theme.strong }
                Dot { anchors.right: parent.right; anchors.top: parent.top; size: 12; tone: "accent"; pulse: true }
            }
            Column {
                anchors.verticalCenter: parent.verticalCenter
                spacing: 3
                MonoLabel { text: "Drop · " + (is.req ? F.peerModel(is.req.from) : "") }
                Txt { text: is.req ? is.req.from.alias : ""; lines: 1; width: is.width > 560 ? 340 : is.width - 170; font.pixelSize: Theme.tLg; font.weight: Font.Medium; font.letterSpacing: -0.4 }
            }
        }
    }

    Txt {
        width: parent.width
        color: Theme.text2
        text: !is.req ? "" : is.isText ? "Wants to send you a message." : "Wants to send you " + (is.req.count === 1 ? "a file" : is.req.count + " files") + " · " + F.size(is.req.totalSize) + "."
    }

    // a message: shown right here
    Card {
        visible: is.isText
        width: parent.width
        implicitHeight: msg.implicitHeight + 32
        color: Theme.bg2
        Txt { id: msg; x: 16; y: 16; width: parent.width - 32; text: is.isText ? is.req.text : ""; lines: 10; font.pixelSize: Theme.tMd }
    }

    // files: the first six, then a count
    Card {
        visible: !is.isText && !!is.req
        width: parent.width
        implicitHeight: files.implicitHeight
        Column {
            id: files
            width: parent.width
            Repeater {
                model: is.req && !is.isText ? is.req.files.slice(0, 6) : []
                Row1 {
                    required property var modelData
                    required property int index
                    tappable: false
                    minH: 48
                    padV: Theme.s2
                    last: index === Math.min(5, is.req.files.length - 1) && is.req.files.length <= 6
                    Icon { name: F.fileIcon(modelData); size: 18; color: Theme.text2 }
                    Txt { Layout.fillWidth: true; text: modelData.fileName; lines: 1; font.pixelSize: Theme.tSm }
                    MonoLabel { text: F.size(modelData.size) }
                }
            }
            Row1 {
                visible: !!is.req && is.req.files.length > 6
                tappable: false
                minH: 44
                last: true
                Txt { Layout.fillWidth: true; text: is.req ? "and " + (is.req.files.length - 6) + " more" : ""; color: Theme.text3; font.pixelSize: Theme.tSm }
            }
        }
    }

    Pill { visible: is.noRoom; tone: "urgent"; dot: true; text: is.req ? "Not enough space: " + F.size(is.req.freeBytes) + " free" : "" }
    Txt {
        visible: !!is.req && !is.req.from.verified
        width: parent.width
        color: Theme.text3
        font.pixelSize: Theme.tXs
        text: "This device did not prove who it is (an older LocalSend). Accept only if you expect it."
    }

    Item {
        width: parent.width
        height: 44
        Row {
            anchors.verticalCenter: parent.verticalCenter
            spacing: 12
            Check { on: is.remember; anchors.verticalCenter: parent.verticalCenter; onClicked: is.remember = !is.remember }
            Txt { text: "Remember this device"; font.pixelSize: Theme.tSm; color: Theme.text2; anchors.verticalCenter: parent.verticalCenter; MouseArea { anchors.fill: parent; anchors.margins: -12; onClicked: is.remember = !is.remember } }
        }
    }

    Flow {
        width: parent.width
        spacing: 10
        layoutDirection: Qt.RightToLeft
        Btn {
            kind: "accent"
            icon: "check"
            text: is.isText ? "Accept message" : "Accept"
            enabled: !is.busy && !is.noRoom
            onClicked: { is.busy = true; is.client.accept(is.req, is.remember).then(function () { is.busy = false; }, function () { is.busy = false; }); }
        }
        Btn {
            text: "Decline"
            enabled: !is.busy
            onClicked: { is.busy = true; is.client.decline(is.req).then(function () { is.busy = false; }, function () { is.busy = false; }); }
        }
        Btn {
            visible: is.isText
            kind: "ghost"
            icon: "copy"
            text: "Copy"
            onClicked: { is.client.copyText(is.req.text); Store.toast("success", "Copied"); }
        }
    }
}
