// Orbit native: the Orbit OS tablet UI. Talks to the hub on 127.0.0.1:8787 (REST + WebSocket,
// shared/protocol.ts) and to the tablet's device service on 127.0.0.1:8790.
#include <QCoreApplication>
#include <QFont>
#include <QLocalSocket>
#include "native.h"
#include <QGuiApplication>
#include <QQmlApplicationEngine>
#include <QQuickWindow>

int main(int argc, char *argv[]) {
    // `orbit --send power|volup|voldown|home|assistant`: tell the running shell (sway key bindings)
    if (argc == 3 && qstrcmp(argv[1], "--send") == 0) {
        QCoreApplication app(argc, argv);
        QLocalSocket s;
        s.connectToServer(Native::socketPath());
        if (!s.waitForConnected(1000)) return 1;
        s.write(QByteArray(argv[2]) + '\n');
        s.waitForBytesWritten(1000);
        s.disconnectFromServer();
        return 0;
    }

    // Software rendering is the default on the tablet (fast for this flat UI, and independent of
    // the Adreno driver); ORBIT_RENDERER=gl opts into the GPU.
    if (qEnvironmentVariable("ORBIT_RENDERER") != QLatin1String("gl") && qEnvironmentVariableIsEmpty("QT_QUICK_BACKEND"))
        QQuickWindow::setGraphicsApi(QSGRendererInterface::Software);

    QGuiApplication::setApplicationName(QStringLiteral("orbit"));
    QGuiApplication::setOrganizationName(QStringLiteral("orbit"));
    QGuiApplication::setDesktopFileName(QStringLiteral("orbit")); // Wayland app_id (sway rules)
    QGuiApplication app(argc, argv);

    QFont font(QStringLiteral("Inter"));
    font.setStyleHint(QFont::SansSerif);
    font.setPixelSize(15);
    app.setFont(font);

    QQmlApplicationEngine engine;
    engine.addImportPath(QStringLiteral("qrc:/"));
    QObject::connect(&engine, &QQmlApplicationEngine::objectCreationFailed, &app, [] { QCoreApplication::exit(1); }, Qt::QueuedConnection);
    engine.load(QUrl(QStringLiteral("qrc:/Orbit/qml/Main.qml")));
    return app.exec();
}
