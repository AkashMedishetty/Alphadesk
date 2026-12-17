#include "files.h"

#include <QDateTime>
#include <QDir>
#include <QDirIterator>
#include <QFile>
#include <QFileInfo>
#include <QStorageInfo>
#include <QUrl>

static const QStringList kImages = { "png", "jpg", "jpeg", "gif", "webp", "bmp", "svg" };
static const QStringList kAudio = { "mp3", "m4a", "aac", "ogg", "opus", "flac", "wav" };
static const QStringList kVideo = { "mp4", "m4v", "mkv", "webm", "mov", "avi" };
static const QStringList kText = { "txt", "md", "json", "log", "conf", "ini", "yaml", "yml", "sh", "js", "ts", "py", "qml", "xml" };

QString Files::home() const { return QDir::homePath(); }

bool Files::allowed(const QString &path) const {
    const QString p = QFileInfo(path).absoluteFilePath();
    const QString h = QDir::homePath();
    return p == h || p.startsWith(h + '/') || p == QLatin1String("/media") || p.startsWith(QLatin1String("/media/"));
}

QString Files::kindOf(const QString &path) const {
    const QFileInfo fi(path);
    if (fi.isDir()) return QStringLiteral("folder");
    const QString s = fi.suffix().toLower();
    if (kImages.contains(s)) return QStringLiteral("image");
    if (kAudio.contains(s)) return QStringLiteral("audio");
    if (kVideo.contains(s)) return QStringLiteral("video");
    if (s == QLatin1String("pdf")) return QStringLiteral("pdf");
    if (s == QLatin1String("xlsx") || s == QLatin1String("xls") || s == QLatin1String("csv") || s == QLatin1String("ods")) return QStringLiteral("sheet");
    if (s == QLatin1String("docx") || s == QLatin1String("doc") || s == QLatin1String("odt") || s == QLatin1String("rtf")) return QStringLiteral("doc");
    if (s == QLatin1String("pptx") || s == QLatin1String("ppt") || s == QLatin1String("odp") || s == QLatin1String("key")) return QStringLiteral("slides");
    if (s == QLatin1String("html") || s == QLatin1String("htm")) return QStringLiteral("html");
    if (kText.contains(s)) return QStringLiteral("text");
    return QStringLiteral("file");
}

static QVariantMap entry(const Files *f, const QFileInfo &fi) {
    return { { "name", fi.fileName() }, { "path", fi.absoluteFilePath() }, { "dir", fi.isDir() },
             { "size", double(fi.size()) }, { "modified", double(fi.lastModified().toMSecsSinceEpoch()) },
             { "kind", f->kindOf(fi.absoluteFilePath()) } };
}

QVariantList Files::list(const QString &dir, bool hidden) const {
    QVariantList out;
    if (!allowed(dir)) return out;
    QDir d(dir);
    QDir::Filters flt = QDir::AllEntries | QDir::NoDotAndDotDot;
    if (hidden) flt |= QDir::Hidden;
    for (const QFileInfo &fi : d.entryInfoList(flt, QDir::DirsFirst | QDir::Name | QDir::IgnoreCase)) out.append(entry(this, fi));
    return out;
}

QVariantList Files::find(const QString &dir, const QString &kind, int max) const {
    QVariantList out;
    if (!allowed(dir)) return out;
    QDirIterator it(dir, QDir::Files | QDir::NoDotAndDotDot, QDirIterator::Subdirectories);
    while (it.hasNext() && out.size() < max) {
        const QString p = it.next();
        if (p.contains(QLatin1String("/."))) continue;
        if (kindOf(p) == kind) out.append(entry(this, QFileInfo(p)));
    }
    return out;
}

static bool copyRec(const QString &src, const QString &dst) {
    const QFileInfo fi(src);
    if (!fi.isDir()) return QFile::copy(src, dst);
    if (!QDir().mkpath(dst)) return false;
    for (const QFileInfo &c : QDir(src).entryInfoList(QDir::AllEntries | QDir::NoDotAndDotDot | QDir::Hidden))
        if (!copyRec(c.absoluteFilePath(), dst + '/' + c.fileName())) return false;
    return true;
}

static QString freeName(const QString &dir, const QString &name) {
    QString target = dir + '/' + name;
    if (!QFileInfo::exists(target)) return target;
    const QFileInfo fi(name);
    const QString base = fi.completeBaseName(), suf = fi.suffix();
    for (int i = 2; i < 1000; i++) {
        target = dir + '/' + base + QStringLiteral(" (%1)").arg(i) + (suf.isEmpty() ? QString() : '.' + suf);
        if (!QFileInfo::exists(target)) return target;
    }
    return target;
}

QString Files::copy(const QString &src, const QString &dstDir) const {
    if (!allowed(src) || !allowed(dstDir)) return QStringLiteral("Not allowed here");
    if (QFileInfo(dstDir).absoluteFilePath().startsWith(QFileInfo(src).absoluteFilePath() + '/')) return QStringLiteral("Cannot copy a folder into itself");
    return copyRec(src, freeName(dstDir, QFileInfo(src).fileName())) ? QString() : QStringLiteral("Copy failed");
}

QString Files::move(const QString &src, const QString &dstDir) const {
    if (!allowed(src) || !allowed(dstDir)) return QStringLiteral("Not allowed here");
    const QString dst = freeName(dstDir, QFileInfo(src).fileName());
    if (QFile::rename(src, dst)) return {};
    // across drives: copy, then remove
    if (!copyRec(src, dst)) return QStringLiteral("Move failed");
    return remove(src);
}

QString Files::rename(const QString &path, const QString &name) const {
    if (!allowed(path) || name.isEmpty() || name.contains('/') || name == QLatin1String("..")) return QStringLiteral("Invalid name");
    const QString dst = QFileInfo(path).absolutePath() + '/' + name;
    if (QFileInfo::exists(dst)) return QStringLiteral("That name is taken");
    return QFile::rename(path, dst) ? QString() : QStringLiteral("Rename failed");
}

QString Files::remove(const QString &path) const {
    const QFileInfo fi(path);
    if (!allowed(path) || fi.absoluteFilePath() == QDir::homePath() || fi.absoluteFilePath() == QLatin1String("/media")) return QStringLiteral("Not allowed here");
    const bool ok = fi.isDir() && !fi.isSymLink() ? QDir(path).removeRecursively() : QFile::remove(path);
    return ok ? QString() : QStringLiteral("Delete failed");
}

QString Files::mkdir(const QString &dir, const QString &name) const {
    if (!allowed(dir) || name.isEmpty() || name.contains('/')) return QStringLiteral("Invalid name");
    return QDir(dir).mkdir(name) ? QString() : QStringLiteral("Could not create the folder");
}

QString Files::readText(const QString &path, int maxBytes) const {
    if (!allowed(path)) return {};
    QFile f(path);
    if (!f.open(QIODevice::ReadOnly)) return {};
    return QString::fromUtf8(f.read(maxBytes));
}

QVariantMap Files::usage(const QString &path) const {
    const QStorageInfo s(path);
    return { { "total", double(s.bytesTotal()) }, { "free", double(s.bytesAvailable()) }, { "name", s.displayName() } };
}

QString Files::url(const QString &path) const { return QUrl::fromLocalFile(path).toString(); }

bool Files::mounted(const QString &path) const {
    const QStorageInfo s(path);
    return s.isValid() && s.isReady() && QDir(s.rootPath()).canonicalPath() == QDir(path).canonicalPath();
}
