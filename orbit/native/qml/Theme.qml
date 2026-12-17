pragma Singleton
import QtQuick

// Orbit design tokens (client/src/app.css). "system" follows ORBIT_THEME (dark on the tablet).
QtObject {
    id: t
    property string pref: "system"
    readonly property bool dark: pref === "dark" || (pref === "system" && Qt.styleHints.colorScheme !== 2)

    readonly property color bg: dark ? "#0a0c0f" : "#f4f5f7"
    readonly property color bg2: dark ? "#0f1216" : "#eceef2"
    readonly property color surface: dark ? "#14181d" : "#ffffff"
    readonly property color surface2: dark ? "#1a1f26" : "#f3f4f7"
    readonly property color surface3: dark ? "#232933" : "#e7eaef"
    readonly property color line: dark ? Qt.rgba(1, 1, 1, 0.065) : Qt.rgba(16 / 255, 20 / 255, 28 / 255, 0.08)
    readonly property color line2: dark ? Qt.rgba(1, 1, 1, 0.11) : Qt.rgba(16 / 255, 20 / 255, 28 / 255, 0.14)
    readonly property color text: dark ? "#eef1f5" : "#0d1117"
    readonly property color text2: dark ? "#a4adba" : "#4a5361"
    readonly property color text3: dark ? "#8a95a5" : "#5f6876"
    readonly property color badgeInk: dark ? "#2a0a0a" : "#ffffff"
    readonly property color accent: dark ? "#8e9dff" : "#4157ec"
    readonly property color accentInk: dark ? "#0a0c12" : "#ffffff"
    readonly property color accentSoft: dark ? Qt.rgba(142 / 255, 157 / 255, 1, 0.13) : Qt.rgba(65 / 255, 87 / 255, 236 / 255, 0.1)
    readonly property color urgent: dark ? "#ff6b6b" : "#b8282f"
    readonly property color urgentSoft: dark ? Qt.rgba(1, 107 / 255, 107 / 255, 0.13) : Qt.rgba(220 / 255, 61 / 255, 67 / 255, 0.1)
    readonly property color warn: dark ? "#f5be5b" : "#8a5a00"
    readonly property color warnSoft: dark ? Qt.rgba(245 / 255, 190 / 255, 91 / 255, 0.13) : Qt.rgba(214 / 255, 150 / 255, 20 / 255, 0.13)
    readonly property color success: dark ? "#4cd49a" : "#0e7346"
    readonly property color successSoft: dark ? Qt.rgba(76 / 255, 212 / 255, 154 / 255, 0.13) : Qt.rgba(24 / 255, 145 / 255, 90 / 255, 0.1)
    readonly property color overlay: dark ? Qt.rgba(3 / 255, 4 / 255, 6 / 255, 0.62) : Qt.rgba(14 / 255, 17 / 255, 23 / 255, 0.36)
    readonly property color wa: "#25d366"

    // spacing (4-pt), radius, type
    readonly property int s1: 4
    readonly property int s2: 8
    readonly property int s3: 12
    readonly property int s4: 16
    readonly property int s5: 20
    readonly property int s6: 24
    readonly property int s7: 32
    readonly property int s8: 40
    readonly property int s9: 56
    readonly property int rXs: 6
    readonly property int rSm: 10
    readonly property int r: 14
    readonly property int rLg: 20

    readonly property int t2xs: 11
    readonly property int tXs: 12
    readonly property real tSm: 13.5
    readonly property int tBase: 15
    readonly property int tMd: 17
    readonly property int tLg: 20
    readonly property int tXl: 26
    readonly property int t2xl: 34
    readonly property int t3xl: 52
    readonly property string mono: "DejaVu Sans Mono"

    function tone(name) {
        switch (name) {
        case "accent": return accent;
        case "urgent": return urgent;
        case "warn": return warn;
        case "success": case "live": return success;
        default: return text2;
        }
    }
    function toneSoft(name) {
        switch (name) {
        case "accent": return accentSoft;
        case "urgent": return urgentSoft;
        case "warn": return warnSoft;
        case "success": case "live": return successSoft;
        default: return surface3;
        }
    }
}
