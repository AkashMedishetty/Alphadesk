#pragma once
// ShellProcess: runs commands for the Terminal app (sh -c, as the logged-in user), streaming
// output. Not a TTY: full-screen programs (nano, htop) are not supported.
#include <QObject>
#include <QProcess>
#include <QtQml/qqmlregistration.h>

class ShellProcess : public QObject {
    Q_OBJECT
    QML_ELEMENT
    Q_PROPERTY(bool running READ running NOTIFY runningChanged)
    Q_PROPERTY(QString cwd READ cwd WRITE setCwd NOTIFY cwdChanged)

public:
    explicit ShellProcess(QObject *parent = nullptr);
    ~ShellProcess() override;
    bool running() const { return m_proc.state() != QProcess::NotRunning; }
    QString cwd() const { return m_cwd; }
    void setCwd(const QString &c);

    Q_INVOKABLE void run(const QString &command);
    Q_INVOKABLE void write(const QString &text);
    Q_INVOKABLE void interrupt();

signals:
    void output(const QString &text, bool error);
    void finished(int code);
    void runningChanged();
    void cwdChanged();

private:
    QProcess m_proc;
    QString m_cwd;
};
