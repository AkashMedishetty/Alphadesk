#pragma once
// Ooxml: small, forgiving readers for Word (.docx) and PowerPoint (.pptx) files. They turn the
// package (a zip of XML parts, read with Qt's QZipReader) into plain QVariant data that QML lays
// out itself — a reading view, not a layout engine. See docs/OFFICE.md for what is covered.
//
// readDocx → { title, text, blocks: [ … ] } where a block is one of
//   { type: "h", level: 0 (title) | 1…6 | 7 (subtitle), html, text }
//   { type: "p", html, text, align: left|center|right|justify, quote: bool }
//   { type: "li", html, text, level, marker }
//   { type: "image", src, w, h }                       (w, h in points)
//   { type: "table", cols: [fractions], rows: [ { header, cells: [ { html, span, shade } ] } ] }
//   { type: "pagebreak" }   { type: "space" }
// Run sizes in html are "@<ratio>@" tokens (ratio to the body size) for QML to turn into pixels.
//
// readPptx → { ratio, designWidth, text, slides: [ { bg, bgImage, title, notes, hidden, items } ] }
// Item positions are fractions of the slide; pixel values (fonts, lines, insets) are for a slide
// `designWidth` (960) px wide, so QML scales the whole slide.
#include <QByteArray>
#include <QString>
#include <QVariantMap>

namespace Ooxml {
QVariantMap readDocx(const QString &path, const QString &imagePrefix);
QVariantMap readPptx(const QString &path, const QString &imagePrefix);
QByteArray zipEntry(const QString &path, const QString &entry);
}
