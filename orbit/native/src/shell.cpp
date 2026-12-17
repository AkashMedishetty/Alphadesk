#include "shell.h"

#include <QDir>
#include <QRegularExpression>
#include <csignal>

static QString clean(const QByteArray &b) {
    static const QRegularExpression ansi(QStringLiteral("\\x1B\\[[0-9;?]*[ -/]*[@-~]|\\x1B[@-Z\\\\-_]|\\r(?!\\n)"));
    return QString::fromUtf8(b).remove(ansi);
}

ShellProcess::ShellProcess(QObject *parent) : QObject(parent), m_cwd(QDir::homePath()) {
    connect(&m_proc, &QProcess::readyReadStandardOutput, this, [this] { emit output(clean(m_proc.readAllStandardOutput()), false); });
    connect(&m_proc, &QProcess::readyReadStandardError, this, [this] { emit output(clean(m_proc.readAllStandardError()), true); });
    connect(&m_proc, &QProcess::stateChanged, this, [this] { emit runningChanged(); });
    connect(&m_proc, &QProcess::finished, this, [this](int code, QProcess::ExitStatus) { emit finished(code); });
    QProcessEnvironment env = QProcessEnvironment::systemEnvironment();
    env.insert(QStringLiteral("TERM"), QStringLiteral("dumb"));
    env.insert(QStringLiteral("PAGER"), QStringLiteral("cat"));
    env.insert(QStringLiteral("COLUMNS"), QStringLiteral("100"));
    m_proc.setProcessEnvironment(env);
}

ShellProcess::~ShellProcess() {
    if (running()) { m_proc.kill(); m_proc.waitForFinished(500); }
}

void ShellProcess::setCwd(const QString &c) {
    const QString abs = QDir(m_cwd).absoluteFilePath(c);
    if (!QDir(abs).exists() || abs == m_cwd) return;
    m_cwd = QDir::cleanPath(abs);
    emit cwdChanged();
}

void ShellProcess::run(const QString &command) {
    if (running()) return;
    // `cd` changes the shell's folder for the next commands
    static const QRegularExpression cdRe(QStringLiteral("^\\s*cd(?:\\s+(.*))?\\s*$"));
    const auto m = cdRe.match(command);
    if (m.hasMatch()) {
        QString target = m.captured(1).trimmed();
        if (target.isEmpty() || target == QLatin1String("~")) target = QDir::homePath();
        else if (target.startsWith(QLatin1String("~/"))) target = QDir::homePath() + target.mid(1);
        const QString abs = QDir(m_cwd).absoluteFilePath(target);
        if (QDir(abs).exists()) setCwd(abs);
        else emit output(QStringLiteral("cd: no such folder: %1\n").arg(target), true);
        emit finished(0);
        return;
    }
    m_proc.setWorkingDirectory(m_cwd);
    m_proc.start(QStringLiteral("/bin/sh"), { QStringLiteral("-c"), command + QStringLiteral(" 2>&1 </dev/null") });
}

void ShellProcess::write(const QString &text) { if (running()) m_proc.write(text.toUtf8()); }

void ShellProcess::interrupt() {
    if (!running()) return;
    ::kill(-pid_t(m_proc.processId()), SIGINT);
    ::kill(pid_t(m_proc.processId()), SIGINT);
    m_proc.terminate();
}
