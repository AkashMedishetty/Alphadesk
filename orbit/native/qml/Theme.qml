pragma Singleton
import QtQuick

// Orbit OS design tokens — the PurpleHat brand (brand/BRIEF.md):
//   Warm White #F4F1EB is the ground (~70%), Violet #2A0D6E is structure (~20%), Electric Blue
//   #2563EB is the spark (~10%: dots, live, selection), Night Ink #1A1033 is text.
// Flat colour only: no gradients, glows or soft blurs. Shapes come from the mark: round-capped
// monoline strokes, capsules and dots. Light ("day") is the default; "dark" is night ink.
QtObject {
    id: t
    property string pref: "system"
    readonly property bool dark: pref === "dark"

    // ─── brand ───
    readonly property color violet: "#2A0D6E"
    readonly property color blue: "#2563EB"
    readonly property color warm: "#F4F1EB"
    readonly property color ink: "#1A1033"

    // ─── grounds and surfaces ───
    readonly property color bg: dark ? "#120B26" : "#F4F1EB"
    readonly property color bg2: dark ? "#170F30" : "#EEEAE2"
    readonly property color surface: dark ? "#1E1540" : "#FBFAF7"
    readonly property color surface2: dark ? "#271C4F" : "#EAE6DD"
    readonly property color surface3: dark ? "#32265F" : "#E1DCD1"
    readonly property color line: dark ? Qt.rgba(244 / 255, 241 / 255, 235 / 255, 0.08) : Qt.rgba(26 / 255, 16 / 255, 51 / 255, 0.08)
    readonly property color line2: dark ? Qt.rgba(244 / 255, 241 / 255, 235 / 255, 0.15) : Qt.rgba(26 / 255, 16 / 255, 51 / 255, 0.15)

    // ─── text ───
    readonly property color text: dark ? "#F4F1EB" : "#1A1033"
    readonly property color text2: dark ? "#B8B1CC" : "#5D5672"
    readonly property color text3: dark ? "#8A82A3" : "#8C8699"
    readonly property color badgeInk: "#FFFFFF"

    // ─── roles ───
    // "accent" is the spark (blue); "strong" is structure (violet in day, warm in night)
    readonly property color accent: dark ? "#4F86F7" : "#2563EB"
    readonly property color accentInk: "#FFFFFF"
    readonly property color accentSoft: dark ? Qt.rgba(79 / 255, 134 / 255, 247 / 255, 0.18) : Qt.rgba(37 / 255, 99 / 255, 235 / 255, 0.10)
    readonly property color strong: dark ? "#F4F1EB" : "#2A0D6E"
    readonly property color strongInk: dark ? "#1A1033" : "#F4F1EB"
    readonly property color strongSoft: dark ? Qt.rgba(244 / 255, 241 / 255, 235 / 255, 0.10) : Qt.rgba(42 / 255, 13 / 255, 110 / 255, 0.08)
    readonly property color urgent: dark ? "#FF7A7A" : "#C2362F"
    readonly property color urgentSoft: dark ? Qt.rgba(1, 122 / 255, 122 / 255, 0.14) : Qt.rgba(194 / 255, 54 / 255, 47 / 255, 0.09)
    readonly property color warn: dark ? "#F2B65A" : "#9A5B00"
    readonly property color warnSoft: dark ? Qt.rgba(242 / 255, 182 / 255, 90 / 255, 0.14) : Qt.rgba(196 / 255, 122 / 255, 10 / 255, 0.11)
    readonly property color success: dark ? "#5FD39B" : "#1B7A4E"
    readonly property color successSoft: dark ? Qt.rgba(95 / 255, 211 / 255, 155 / 255, 0.14) : Qt.rgba(27 / 255, 122 / 255, 78 / 255, 0.10)
    readonly property color overlay: dark ? Qt.rgba(8 / 255, 5 / 255, 18 / 255, 0.6) : Qt.rgba(26 / 255, 16 / 255, 51 / 255, 0.28)
    readonly property color wa: "#1FA855"

    // ─── spacing (4-pt), radius ───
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
    readonly property int r: 16
    readonly property int rLg: 22
    readonly property int rXl: 28

    // ─── type: DM Sans (stand-in for Satoshi), DM Mono for production labels ───
    readonly property string sans: "DM Sans"
    readonly property string mono: "DM Mono"
    readonly property int t2xs: 11
    readonly property int tXs: 12
    readonly property int tSm: 13
    readonly property int tBase: 15
    readonly property int tMd: 17
    readonly property int tLg: 20
    readonly property int tXl: 26
    readonly property int t2xl: 34
    readonly property int t3xl: 56

    // ─── motion ───
    // the dots' character: quick out, a small overshoot, settle (the brand's drop / bounce)
    readonly property int fast: 140
    readonly property int med: 260
    readonly property int slow: 420
    readonly property int easeOut: Easing.OutQuint
    readonly property int easeSettle: Easing.OutBack

    function tone(name) {
        switch (name) {
        case "accent": return accent;
        case "urgent": return urgent;
        case "warn": return warn;
        case "success": case "live": return success;
        case "strong": return strong;
        default: return text2;
        }
    }
    function toneSoft(name) {
        switch (name) {
        case "accent": return accentSoft;
        case "urgent": return urgentSoft;
        case "warn": return warnSoft;
        case "success": case "live": return successSoft;
        case "strong": return strongSoft;
        default: return surface2;
        }
    }
}
