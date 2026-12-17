#pragma once
// Docs: the Documents app's native side (docs/OFFICE.md).
//  - PDF via Poppler (poppler-qt6): open, page sizes, search, page text; pages are rendered on
//    demand at the size QML asks for by the "docs" image provider:
//      image://docs/pdf/<handle>/<page>        (sourceSize.width = pixels wanted)
//      image://docs/thumb/<percent-encoded path>  (first page of a PDF, for the library)
//      image://docs/zip/<handle>/<entry>       (a picture inside a .docx / .pptx)
//  - .docx and .pptx are parsed in ooxml.cpp into plain data for QML to lay out.
//  - text files: read / write; the clipboard.
// The image provider is registered on the engine when QML first touches the singleton.
#include <QObject>
#include <QVariantList>
#include <QVariantMap>
#include <QtQml/qqmlregistration.h>

class QQmlEngine;
class QJSEngine;

class Docs : public QObject {
    Q_OBJECT
    QML_ELEMENT
    QML_SINGLETON
    /** False when the app was built without Poppler (PDFs cannot be opened). */
    Q_PROPERTY(bool pdfSupported READ pdfSupported CONSTANT)

public:
    // Not default-constructible on purpose: Qt 6.4 then builds the singleton through create(),
    // which registers the image provider on the engine.
    explicit Docs(QObject *parent) : QObject(parent) {}
    static Docs *create(QQmlEngine *qml, QJSEngine *js);
    bool pdfSupported() const;

    /** {handle, pages, sizes: [{w, h}] in points, title} or {error}. */
    Q_INVOKABLE QVariantMap openPdf(const QString &path);
    /** Matches of `text` (case-insensitive): [{page, x, y, w, h}] as fractions of the page. */
    Q_INVOKABLE QVariantList searchPdf(int handle, const QString &text);
    Q_INVOKABLE QString pdfText(int handle, int page);
    /** {handle, title, blocks: [...], text} or {error} — see ooxml.h for the block shapes. */
    Q_INVOKABLE QVariantMap openDocx(const QString &path);
    /** {handle, ratio, slides: [...], text} or {error}. */
    Q_INVOKABLE QVariantMap openPptx(const QString &path);
    Q_INVOKABLE void close(int handle);

    Q_INVOKABLE QString readText(const QString &path) const;
    /** "" on success, else a short reason. */
    Q_INVOKABLE QString writeText(const QString &path, const QString &text) const;
    Q_INVOKABLE bool exists(const QString &path) const;
    Q_INVOKABLE void copyText(const QString &text) const;
};
