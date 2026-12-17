#pragma once
// Native: the few things QML cannot do on its own — persistence (atomic files in the app data
// dir), environment, window screenshots for headless tests, and the hub/device base URLs.
#include <QObject>
#include <QString>
#include <QVariantList>
#include <QtQml/qqmlregistration.h>

class QQuickWindow;
class QLocalServer;

class Native : public QObject {
    Q_OBJECT
    QML_ELEMENT
    QML_SINGLETON
    Q_PROPERTY(QString version READ version CONSTANT)
    Q_PROPERTY(QString hubUrl READ hubUrl CONSTANT)
    Q_PROPERTY(QString deviceUrl READ deviceUrl CONSTANT)
    Q_PROPERTY(bool orbitOS READ orbitOS CONSTANT)
    Q_PROPERTY(QString timeZone READ timeZone CONSTANT)
    /** True when drawing on the GPU (effects such as the goo shader are available). */
    Q_PROPERTY(bool gpu READ gpu CONSTANT)
    /** Last touch / key / mouse input (ms since epoch), for auto-lock and the night clock. */
    Q_PROPERTY(double lastInput READ lastInput NOTIFY lastInputChanged)

public:
    explicit Native(QObject *parent = nullptr);

    QString version() const;
    QString hubUrl() const;
    QString deviceUrl() const;
    bool orbitOS() const;
    bool gpu() const;
    QString timeZone() const;

    /** Stored value for key, or "" (files under the app data dir; keys are [a-z.]+). */
    Q_INVOKABLE QString load(const QString &key) const;
    /** Atomic write; an empty value deletes the key. */
    Q_INVOKABLE bool save(const QString &key, const QString &value) const;
    Q_INVOKABLE QString env(const QString &name) const;
    /** Saves the window as a PNG (headless screen tests). */
    Q_INVOKABLE bool grab(QObject *window, const QString &path) const;
    Q_INVOKABLE void quit() const;

    /** On-screen keyboard → the focused text field: commit text, or a special key (Qt::Key). */
    Q_INVOKABLE void commitText(const QString &text) const;
    Q_INVOKABLE void sendKey(int key, int modifiers = 0) const;
    /** UTC offset in minutes of an IANA zone right now (world clocks); 0 when unknown. */
    Q_INVOKABLE int zoneOffset(const QString &zone) const;
    /** Custom app / scene manifests: JSON objects from /etc/orbit/<kind>.d and <state>/<kind>. */
    Q_INVOKABLE QVariantList manifests(const QString &kind) const;
    /** Write (or with "" remove) a user manifest: <state>/<kind>/<id>.json (kind apps|scenes). */
    Q_INVOKABLE bool saveManifest(const QString &kind, const QString &id, const QString &json) const;
    double lastInput() const { return m_lastInput; }

    /** Socket for `orbit --send <command>` (hardware keys bound in sway). */
    static QString socketPath();

signals:
    void lastInputChanged();
    /** A command from `orbit --send`: power, volup, voldown, home, assistant. */
    void command(const QString &name);

protected:
    bool eventFilter(QObject *obj, QEvent *ev) override;

private:
    QString path(const QString &key) const;
    QString m_dir;
    double m_lastInput = 0;
    QLocalServer *m_server = nullptr;
};
