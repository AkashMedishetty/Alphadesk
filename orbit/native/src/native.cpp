#include "native.h"

#include <QCoreApplication>
#include <QDir>
#include <QFile>
#include <QImage>
#include <QQuickWindow>
#include <QRegularExpression>
#include <QSaveFile>
#include <QStandardPaths>
#include <QTimeZone>

Native::Native(QObject *parent) : QObject(parent) {
    m_dir = qEnvironmentVariable("ORBIT_STATE_DIR");
    if (m_dir.isEmpty()) m_dir = QStandardPaths::writableLocation(QStandardPaths::AppDataLocation);
    QDir().mkpath(m_dir);
}

QString Native::version() const { return QStringLiteral(ORBIT_VERSION); }

QString Native::hubUrl() const {
    const QString v = qEnvironmentVariable("ORBIT_HUB_URL");
    return v.isEmpty() ? QStringLiteral("http://127.0.0.1:8787") : v;
}

QString Native::deviceUrl() const {
    const QString v = qEnvironmentVariable("ORBIT_DEVICE_URL");
    return v.isEmpty() ? QStringLiteral("http://127.0.0.1:8790") : v;
}

bool Native::orbitOS() const { return qEnvironmentVariable("ORBIT_PLATFORM", "orbit-os") == QLatin1String("orbit-os"); }

QString Native::timeZone() const { return QString::fromUtf8(QTimeZone::systemTimeZoneId()); }

QString Native::path(const QString &key) const {
    static const QRegularExpression ok(QStringLiteral("^[a-z][a-z.]{0,40}$"));
    if (!ok.match(key).hasMatch()) return {};
    return m_dir + QLatin1Char('/') + key + QStringLiteral(".json");
}

QString Native::load(const QString &key) const {
    QFile f(path(key));
    if (f.fileName().isEmpty() || !f.open(QIODevice::ReadOnly)) return {};
    return QString::fromUtf8(f.readAll());
}

bool Native::save(const QString &key, const QString &value) const {
    const QString p = path(key);
    if (p.isEmpty()) return false;
    if (value.isEmpty()) return QFile::remove(p) || !QFile::exists(p);
    QSaveFile f(p);
    if (!f.open(QIODevice::WriteOnly)) return false;
    f.write(value.toUtf8());
    return f.commit();
}

QString Native::env(const QString &name) const { return qEnvironmentVariable(name.toUtf8().constData()); }

bool Native::grab(QObject *window, const QString &path) const {
    auto *w = qobject_cast<QQuickWindow *>(window);
    if (!w) return false;
    return w->grabWindow().save(path);
}

void Native::quit() const { QCoreApplication::quit(); }
