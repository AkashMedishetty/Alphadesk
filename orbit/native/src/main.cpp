// Orbit native: the Orbit OS tablet UI. Talks to the hub on 127.0.0.1:8787 (REST + WebSocket,
// shared/protocol.ts) and to the tablet's device service on 127.0.0.1:8790.
#include <QCoreApplication>
#include <QFont>
#include <QFontDatabase>
#include <QSurfaceFormat>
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

    // GPU rendering (Adreno 506 via freedreno; tested stable). ORBIT_RENDERER=software is the fallback
    // orbit-shell switches to when the GPU path fails to start.
    if (qEnvironmentVariable("ORBIT_RENDERER") == QLatin1String("software"))
        QQuickWindow::setGraphicsApi(QSGRendererInterface::Software);
    else {
        QSurfaceFormat fmt = QSurfaceFormat::defaultFormat();
        fmt.setRedBufferSize(8);
        fmt.setGreenBufferSize(8);
        fmt.setBlueBufferSize(8);
        fmt.setAlphaBufferSize(0);
        fmt.setSamples(qEnvironmentVariableIntValue("ORBIT_MSAA"));
        QSurfaceFormat::setDefaultFormat(fmt);
    }

    QGuiApplication::setApplicationName(QStringLiteral("orbit"));
    QGuiApplication::setOrganizationName(QStringLiteral("orbit"));
    QGuiApplication::setDesktopFileName(QStringLiteral("orbit")); // Wayland app_id (sway rules)
    QGuiApplication app(argc, argv);

    // PurpleHat type: DM Sans (the kit's stand-in for Satoshi) and DM Mono for production labels
    for (const char *f : { ":/Orbit/brand/fonts/DMSans.ttf", ":/Orbit/brand/fonts/DMMono-Regular.ttf", ":/Orbit/brand/fonts/DMMono-Medium.ttf" })
        QFontDatabase::addApplicationFont(QString::fromLatin1(f));
    QFont font(QStringLiteral("DM Sans"));
    font.setStyleHint(QFont::SansSerif);
    font.setPixelSize(15);
    font.setHintingPreference(QFont::PreferNoHinting);
    app.setFont(font);

    QQmlApplicationEngine engine;
    engine.addImportPath(QStringLiteral("qrc:/"));
    QObject::connect(&engine, &QQmlApplicationEngine::objectCreationFailed, &app, [] { QCoreApplication::exit(1); }, Qt::QueuedConnection);
    engine.load(QUrl(QStringLiteral("qrc:/Orbit/qml/Main.qml")));
    return app.exec();
}
