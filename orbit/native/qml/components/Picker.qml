import QtQuick
import QtQuick.Controls.Basic
import Orbit

// Compact touch picker (day / hour / minute): `count` entries labelled by `display(i)`.
ComboBox {
    id: p
    property int entries: 0
    property var display: function (i) { return String(i); }
    property alias pick: p.currentIndex
    height: 46
    model: { var a = []; for (var i = 0; i < entries; i++) a.push(display(i)); return a; }
}
