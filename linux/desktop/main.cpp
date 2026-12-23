#include "mpris.h"
#include <QGuiApplication>
#include <QIcon>
#include <QQmlApplicationEngine>
#include <QQmlContext>
#include <sys/stat.h>

int main(int argc, char *argv[])
{
    // Hier liegt die Anmeldung, die geht andere Nutzer des Rechners nichts an.
    umask(0077);
    QCoreApplication::setApplicationName("sonocrate");
    QCoreApplication::setApplicationVersion(VERSION);
    QGuiApplication app(argc, argv);
    QGuiApplication::setApplicationDisplayName("Sonocrate");
    QGuiApplication::setDesktopFileName("io.github.marioundmb.sonocrate");
    QGuiApplication::setWindowIcon(QIcon::fromTheme("io.github.marioundmb.sonocrate"));

    Mpris mpris;
    QQmlApplicationEngine engine;
    engine.rootContext()->setContextProperty("mpris", &mpris);
    QObject::connect(&engine, &QQmlApplicationEngine::objectCreationFailed, &app, [] { QCoreApplication::exit(1); }, Qt::QueuedConnection);
    const QByteArray dir = qgetenv("SONOCRATE_QML");
    engine.load(QUrl::fromLocalFile((dir.isEmpty() ? QString(QML_DIR) : QString::fromLocal8Bit(dir)) + "/Main.qml"));
    return app.exec();
}
