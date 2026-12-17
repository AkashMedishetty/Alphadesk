#include "docs.h"
#include "files.h"
#include "ooxml.h"

#include <QClipboard>
#include <QFile>
#include <QFileInfo>
#include <QGuiApplication>
#include <QHash>
#include <QImage>
#include <QMutex>
#include <QPainter>
#include <QQmlEngine>
#include <QQuickImageProvider>
#include <QSaveFile>
#include <QUrl>
#include <memory>

#ifdef ORBIT_HAS_POPPLER
#include <poppler-qt6.h>
#endif

// ─── open documents, shared by the singleton (GUI thread) and the image provider (loader threads)
namespace {
struct Entry {
    QString path;
    QString kind;
    QMutex lock;   // Poppler documents are not safe to render from two threads at once
#ifdef ORBIT_HAS_POPPLER
    std::unique_ptr<Poppler::Document> pdf;
#endif
};
QMutex g_lock;
QHash<int, std::shared_ptr<Entry>> g_docs;
int g_next = 1;

int addEntry(const std::shared_ptr<Entry> &e) {
    QMutexLocker l(&g_lock);
    const int h = g_next++;
    g_docs.insert(h, e);
    return h;
}
std::shared_ptr<Entry> entry(int h) {
    QMutexLocker l(&g_lock);
    return g_docs.value(h);
}

#ifdef ORBIT_HAS_POPPLER
std::unique_ptr<Poppler::Document> loadPdf(const QString &path) {
    auto d = Poppler::Document::load(path);
    if (!d || d->isLocked()) return nullptr;
    d->setRenderHint(Poppler::Document::Antialiasing, true);
    d->setRenderHint(Poppler::Document::TextAntialiasing, true);
    d->setRenderHint(Poppler::Document::TextHinting, true);
    d->setRenderHint(Poppler::Document::ThinLineSolid, true);
    return d;
}

// Renders a page `width` pixels wide on white paper.
QImage renderPage(Poppler::Document *doc, int index, int width) {
    std::unique_ptr<Poppler::Page> page(doc->page(index));
    if (!page) return {};
    const QSizeF pt = page->pageSizeF();
    if (pt.width() <= 0) return {};
    width = qBound(16, width, 4096);
    const double dpi = 72.0 * width / pt.width();
    QImage img = page->renderToImage(dpi, dpi);
    if (img.isNull()) return {};
    if (img.hasAlphaChannel()) {
        QImage paper(img.size(), QImage::Format_RGB32);
        paper.fill(Qt::white);
        QPainter p(&paper);
        p.drawImage(0, 0, img);
        p.end();
        return paper;
    }
    return img;
}
#endif

class Provider : public QQuickImageProvider {
public:
    Provider() : QQuickImageProvider(QQuickImageProvider::Image, QQmlImageProviderBase::ForceAsynchronousImageLoading) {}

    QImage requestImage(const QString &id, QSize *size, const QSize &requested) override {
        QImage img = make(id, requested);
        if (size) *size = img.size();
        return img;
    }

private:
    QImage make(const QString &id, const QSize &requested) {
        const int want = requested.width() > 0 ? requested.width() : 800;
        const int s1 = id.indexOf('/');
        const QString kind = id.left(s1);
        const QString rest = id.mid(s1 + 1);
#ifdef ORBIT_HAS_POPPLER
        if (kind == QLatin1String("pdf")) {
            const QStringList p = rest.split('/');
            if (p.size() < 2) return {};
            auto e = entry(p[0].toInt());
            if (!e || !e->pdf) return {};
            QMutexLocker l(&e->lock);
            return renderPage(e->pdf.get(), p[1].toInt(), want);
        }
        if (kind == QLatin1String("thumb")) {
            const QString path = QUrl::fromPercentEncoding(rest.toUtf8());
            if (!Files().allowed(path)) return {};
            auto d = loadPdf(path);
            return d ? renderPage(d.get(), 0, want) : QImage();
        }
#endif
        if (kind == QLatin1String("zip")) {
            const int s2 = rest.indexOf('/');
            auto e = entry(rest.left(s2).toInt());
            if (!e) return {};
            QImage img = QImage::fromData(Ooxml::zipEntry(e->path, QUrl::fromPercentEncoding(rest.mid(s2 + 1).toUtf8())));
            if (!img.isNull() && requested.width() > 0 && img.width() > requested.width() * 1.5)
                img = img.scaledToWidth(requested.width(), Qt::SmoothTransformation);
            return img;
        }
        return {};
    }
};
}  // namespace

Docs *Docs::create(QQmlEngine *qml, QJSEngine *) {
    if (!qml->imageProvider(QStringLiteral("docs"))) qml->addImageProvider(QStringLiteral("docs"), new Provider);
    return new Docs(nullptr);
}

bool Docs::pdfSupported() const {
#ifdef ORBIT_HAS_POPPLER
    return true;
#else
    return false;
#endif
}

QVariantMap Docs::openPdf(const QString &path) {
    if (!Files().allowed(path) || !QFileInfo::exists(path)) return { { "error", "This file is not available." } };
#ifdef ORBIT_HAS_POPPLER
    auto e = std::make_shared<Entry>();
    e->path = path;
    e->kind = QStringLiteral("pdf");
    e->pdf = loadPdf(path);
    if (!e->pdf) return { { "error", "This PDF could not be opened. It may be damaged or password protected." } };
    QVariantList sizes;
    const int n = e->pdf->numPages();
    for (int i = 0; i < n; i++) {
        std::unique_ptr<Poppler::Page> pg(e->pdf->page(i));
        const QSizeF s = pg ? pg->pageSizeF() : QSizeF(612, 792);
        sizes.append(QVariantMap { { "w", s.width() }, { "h", s.height() } });
    }
    const QString title = e->pdf->info(QStringLiteral("Title")).trimmed();
    const int h = addEntry(e);
    return { { "handle", h }, { "pages", n }, { "sizes", sizes }, { "title", title } };
#else
    return { { "error", "PDF support is not installed on this tablet (poppler-qt6)." } };
#endif
}

QVariantList Docs::searchPdf(int handle, const QString &text) {
    QVariantList out;
#ifdef ORBIT_HAS_POPPLER
    auto e = entry(handle);
    if (!e || !e->pdf || text.trimmed().isEmpty()) return out;
    QMutexLocker l(&e->lock);
    const int n = e->pdf->numPages();
    for (int i = 0; i < n && out.size() < 500; i++) {
        std::unique_ptr<Poppler::Page> pg(e->pdf->page(i));
        if (!pg) continue;
        const QSizeF s = pg->pageSizeF();
        for (const QRectF &r : pg->search(text.trimmed(), Poppler::Page::IgnoreCase))
            out.append(QVariantMap { { "page", i }, { "x", r.x() / s.width() }, { "y", r.y() / s.height() },
                                     { "w", r.width() / s.width() }, { "h", r.height() / s.height() } });
    }
#else
    Q_UNUSED(handle) Q_UNUSED(text)
#endif
    return out;
}

QString Docs::pdfText(int handle, int page) {
#ifdef ORBIT_HAS_POPPLER
    auto e = entry(handle);
    if (!e || !e->pdf) return {};
    QMutexLocker l(&e->lock);
    QString out;
    const int from = page < 0 ? 0 : page, to = page < 0 ? e->pdf->numPages() : page + 1;
    for (int i = from; i < to; i++) {
        std::unique_ptr<Poppler::Page> pg(e->pdf->page(i));
        if (pg) out += pg->text(QRectF()) + QStringLiteral("\n\n");
    }
    return out.trimmed();
#else
    Q_UNUSED(handle) Q_UNUSED(page)
    return {};
#endif
}

QVariantMap Docs::openDocx(const QString &path) {
    if (!Files().allowed(path) || !QFileInfo::exists(path)) return { { "error", "This file is not available." } };
    auto e = std::make_shared<Entry>();
    e->path = path;
    e->kind = QStringLiteral("doc");
    const int h = addEntry(e);
    QVariantMap m = Ooxml::readDocx(path, QStringLiteral("image://docs/zip/%1/").arg(h));
    m.insert(QStringLiteral("handle"), h);
    return m;
}

QVariantMap Docs::openPptx(const QString &path) {
    if (!Files().allowed(path) || !QFileInfo::exists(path)) return { { "error", "This file is not available." } };
    auto e = std::make_shared<Entry>();
    e->path = path;
    e->kind = QStringLiteral("slides");
    const int h = addEntry(e);
    QVariantMap m = Ooxml::readPptx(path, QStringLiteral("image://docs/zip/%1/").arg(h));
    m.insert(QStringLiteral("handle"), h);
    return m;
}

void Docs::close(int handle) {
    QMutexLocker l(&g_lock);
    g_docs.remove(handle);
}

QString Docs::readText(const QString &path) const {
    if (!Files().allowed(path)) return {};
    QFile f(path);
    if (!f.open(QIODevice::ReadOnly)) return {};
    return QString::fromUtf8(f.read(4 * 1024 * 1024));
}

QString Docs::writeText(const QString &path, const QString &text) const {
    if (!Files().allowed(path)) return QStringLiteral("Not allowed here");
    QSaveFile f(path);
    if (!f.open(QIODevice::WriteOnly)) return QStringLiteral("Could not save");
    f.write(text.toUtf8());
    return f.commit() ? QString() : QStringLiteral("Could not save");
}

bool Docs::exists(const QString &path) const { return Files().allowed(path) && QFileInfo::exists(path); }

void Docs::copyText(const QString &text) const {
    if (auto *c = QGuiApplication::clipboard()) c->setText(text);
}
