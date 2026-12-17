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
#include <QDateTime>
#include <QGuiApplication>
#include <QInputMethodEvent>
#include <QJsonDocument>
#include <QJsonObject>
#include <QKeyEvent>
#include <QLocalServer>
#include <QLocalSocket>

Native::Native(QObject *parent) : QObject(parent) {
    m_dir = qEnvironmentVariable("ORBIT_STATE_DIR");
    if (m_dir.isEmpty()) m_dir = QStandardPaths::writableLocation(QStandardPaths::AppDataLocation);
    QDir().mkpath(m_dir);
    m_lastInput = QDateTime::currentMSecsSinceEpoch();
    if (QCoreApplication::instance()) QCoreApplication::instance()->installEventFilter(this);

    m_server = new QLocalServer(this);
    m_server->setSocketOptions(QLocalServer::UserAccessOption);
    QLocalServer::removeServer(socketPath());
    if (m_server->listen(socketPath())) {
        connect(m_server, &QLocalServer::newConnection, this, [this] {
            while (QLocalSocket *s = m_server->nextPendingConnection()) {
                connect(s, &QLocalSocket::readyRead, this, [this, s] {
                    while (s->canReadLine()) {
                        const QString cmd = QString::fromUtf8(s->readLine()).trimmed();
                        static const QRegularExpression ok(QStringLiteral("^[a-z]{1,20}$"));
                        if (ok.match(cmd).hasMatch()) emit command(cmd);
                    }
                });
                connect(s, &QLocalSocket::disconnected, s, &QObject::deleteLater);
            }
        });
    }
}

QString Native::socketPath() {
    QString dir = qEnvironmentVariable("XDG_RUNTIME_DIR");
    if (dir.isEmpty()) dir = QDir::tempPath();
    return dir + QStringLiteral("/orbit-shell.sock");
}

bool Native::eventFilter(QObject *obj, QEvent *ev) {
    switch (ev->type()) {
    case QEvent::TouchBegin:
    case QEvent::MouseButtonPress:
    case QEvent::KeyPress:
    case QEvent::Wheel: {
        const double now = QDateTime::currentMSecsSinceEpoch();
        if (now - m_lastInput > 1000) {
            m_lastInput = now;
            emit lastInputChanged();
        } else {
            m_lastInput = now;
        }
        break;
    }
    default:
        break;
    }
    return QObject::eventFilter(obj, ev);
}

void Native::commitText(const QString &text) const {
    QObject *f = QGuiApplication::focusObject();
    if (!f || text.isEmpty()) return;
    QInputMethodEvent ev;
    ev.setCommitString(text);
    QCoreApplication::sendEvent(f, &ev);
}

void Native::sendKey(int key, int modifiers) const {
    QObject *f = QGuiApplication::focusObject();
    if (!f) return;
    QString text;
    if (key == Qt::Key_Return || key == Qt::Key_Enter) text = QStringLiteral("\r");
    else if (key == Qt::Key_Backspace) text = QStringLiteral("\b");
    else if (key == Qt::Key_Tab) text = QStringLiteral("\t");
    QKeyEvent press(QEvent::KeyPress, key, Qt::KeyboardModifiers(modifiers), text);
    QCoreApplication::sendEvent(f, &press);
    QKeyEvent release(QEvent::KeyRelease, key, Qt::KeyboardModifiers(modifiers), text);
    QCoreApplication::sendEvent(f, &release);
}

int Native::zoneOffset(const QString &zone) const {
    const QTimeZone tz(zone.toUtf8());
    if (!tz.isValid()) return 0;
    return tz.offsetFromUtc(QDateTime::currentDateTimeUtc()) / 60;
}

bool Native::saveManifest(const QString &kind, const QString &id, const QString &json) const {
    static const QRegularExpression okKind(QStringLiteral("^(apps|scenes)$")), okId(QStringLiteral("^[a-z0-9][a-z0-9-]{0,40}$"));
    if (!okKind.match(kind).hasMatch() || !okId.match(id).hasMatch()) return false;
    const QString dir = m_dir + QLatin1Char('/') + kind;
    QDir().mkpath(dir);
    const QString p = dir + QLatin1Char('/') + id + QStringLiteral(".json");
    if (json.isEmpty()) return QFile::remove(p) || !QFile::exists(p);
    QSaveFile f(p);
    if (!f.open(QIODevice::WriteOnly)) return false;
    f.write(json.toUtf8());
    return f.commit();
}

QVariantList Native::manifests(const QString &kind) const {
    static const QRegularExpression ok(QStringLiteral("^(apps|scenes)$"));
    QVariantList out;
    if (!ok.match(kind).hasMatch()) return out;
    const QStringList dirs = { QStringLiteral("/etc/orbit/") + kind + QStringLiteral(".d"), m_dir + QLatin1Char('/') + kind };
    for (const QString &d : dirs) {
        const QDir dir(d);
        for (const QString &name : dir.entryList({ QStringLiteral("*.json") }, QDir::Files, QDir::Name)) {
            QFile f(dir.filePath(name));
            if (!f.open(QIODevice::ReadOnly) || f.size() > 64 * 1024) continue;
            const QJsonDocument doc = QJsonDocument::fromJson(f.readAll());
            if (doc.isObject()) out.append(doc.object().toVariantMap());
        }
    }
    return out;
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

bool Native::gpu() const {
#ifdef ORBIT_HAS_SHADERS
    return qEnvironmentVariable("ORBIT_RENDERER") != QLatin1String("software");
#else
    return false;
#endif
}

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
