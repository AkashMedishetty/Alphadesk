#pragma once
// Native: the few things QML cannot do on its own — persistence (atomic files in the app data
// dir), environment, window screenshots for headless tests, and the hub/device base URLs.
#include <QObject>
#include <QString>
#include <QtQml/qqmlregistration.h>

class QQuickWindow;

class Native : public QObject {
    Q_OBJECT
    QML_ELEMENT
    QML_SINGLETON
    Q_PROPERTY(QString version READ version CONSTANT)
    Q_PROPERTY(QString hubUrl READ hubUrl CONSTANT)
    Q_PROPERTY(QString deviceUrl READ deviceUrl CONSTANT)
    Q_PROPERTY(bool orbitOS READ orbitOS CONSTANT)
    Q_PROPERTY(QString timeZone READ timeZone CONSTANT)

public:
    explicit Native(QObject *parent = nullptr);

    QString version() const;
    QString hubUrl() const;
    QString deviceUrl() const;
    bool orbitOS() const;
    QString timeZone() const;

    /** Stored value for key, or "" (files under the app data dir; keys are [a-z.]+). */
    Q_INVOKABLE QString load(const QString &key) const;
    /** Atomic write; an empty value deletes the key. */
    Q_INVOKABLE bool save(const QString &key, const QString &value) const;
    Q_INVOKABLE QString env(const QString &name) const;
    /** Saves the window as a PNG (headless screen tests). */
    Q_INVOKABLE bool grab(QObject *window, const QString &path) const;
    Q_INVOKABLE void quit() const;

private:
    QString path(const QString &key) const;
    QString m_dir;
};
