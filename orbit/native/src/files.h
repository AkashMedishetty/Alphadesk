#pragma once
// Files: file operations for the Files app, limited to the user's home and /media (USB drives).
#include <QObject>
#include <QVariantList>
#include <QtQml/qqmlregistration.h>

class Files : public QObject {
    Q_OBJECT
    QML_ELEMENT
    QML_SINGLETON
    Q_PROPERTY(QString home READ home CONSTANT)

public:
    explicit Files(QObject *parent = nullptr) : QObject(parent) {}
    QString home() const;

    /** Entries of a folder: [{name, path, dir, size, modified (ms), kind}] — folders first. */
    Q_INVOKABLE QVariantList list(const QString &dir, bool hidden = false) const;
    Q_INVOKABLE QVariantList find(const QString &dir, const QString &kind, int max = 500) const;
    Q_INVOKABLE QString kindOf(const QString &path) const;
    Q_INVOKABLE bool allowed(const QString &path) const;
    Q_INVOKABLE QString copy(const QString &src, const QString &dstDir) const;   // "" on success, else an error
    Q_INVOKABLE QString move(const QString &src, const QString &dstDir) const;
    Q_INVOKABLE QString rename(const QString &path, const QString &name) const;
    Q_INVOKABLE QString remove(const QString &path) const;
    Q_INVOKABLE QString mkdir(const QString &dir, const QString &name) const;
    Q_INVOKABLE QString readText(const QString &path, int maxBytes = 262144) const;
    Q_INVOKABLE QVariantMap usage(const QString &path) const;
    /** True when a drive is mounted exactly at path (empty /media/cdrom etc. are not). */
    Q_INVOKABLE bool mounted(const QString &path) const;
    Q_INVOKABLE QString url(const QString &path) const;
};
